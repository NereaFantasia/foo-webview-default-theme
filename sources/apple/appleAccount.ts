import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord } from '../../src/server/musicObjects.ts';
import { MUSIC_FAILURE_CODES } from '../../src/server/musicProtocol.ts';
import type { MusicSourceAccount } from '../../src/server/musicSource.ts';
import type { AppleHost } from './appleHost.ts';

const STATE_FILE = 'account.json';
const NATIVE_DIR = 'native';
/** 登录含首启设备置备，答复上限比普通操作更长 */
const LOGIN_TIMEOUT_MS = 65_000;
/** 退出登录时清理原生凭据的时限 */
const LOGOUT_TIMEOUT_MS = 10_000;
/** 自动复核登录的等待上限及最短间隔，单位毫秒 */
const CHECK_TIMEOUT_MS = 4000;
const CHECK_COOLDOWN_MS = 15_000;
const PLAYBACK_READS = new Set([
  'audio-stream',
  'audio',
  'mv-audio-stream',
  'mv-audio',
  'mv-video-stream',
  'mv-video',
]);
const ACCOUNT_OPERATIONS = new Set([
  ...PLAYBACK_READS,
  'mv-info',
  'lyrics',
  'library',
  'library-details',
  'library-shelf',
  'library-search',
  'library-state',
  'library-set',
  'playlist-write',
  'favorites',
  'favorite',
  'personal',
  'recommendations',
  'similar',
  'station',
  'report-play',
  'replay',
  'native-slots',
  'native-slot-remove',
]);

/** 后端只保留最近的警告和错误。操作名来自固定清单，不能写入请求参数或上游错误正文 */
function report(operation: string | undefined, result: string): void {
  const name =
    operation === undefined
      ? 'native-account'
      : ACCOUNT_OPERATIONS.has(operation)
        ? operation
        : 'other';
  console.warn(`[apple] 账号状态 操作=${name} 结果=${result}`);
}

/** 账号摘要，形状见 `wasm/account.go` 的 `account` */
type Profile = Readonly<Record<string, unknown>>;
/** 本地摘要只存展示字段与状态，不含密码、令牌或设备密钥 */
type State = { readonly profile: Profile } | { readonly expired: true } | null;

/** 交给页面的账号状态，不含敏感凭据 */
export type AppleAccountState =
  | { readonly state: 'signed-out' | 'expired' }
  | { readonly state: 'signed-in'; readonly profile: Profile };

export type AppleLoginStartResult =
  | { readonly status: 'signed-in'; readonly profile: Profile }
  | { readonly status: 'needs-2fa'; readonly loginId: string }
  | { readonly status: 'invalid-credentials' };

export type AppleLogin2FAResult =
  | { readonly status: 'signed-in'; readonly profile: Profile }
  | { readonly status: 'invalid-2fa'; readonly loginId: string }
  | { readonly status: 'session-expired' | 'invalid-credentials' };

const profileOf = (state: State): Profile | null =>
  state && 'profile' in state ? state.profile : null;

function summaryOf(state: State): AppleAccountState {
  const profile = profileOf(state);
  if (profile) return { state: 'signed-in', profile };
  return { state: state ? 'expired' : 'signed-out' };
}

function sourceAccountOf(state: State | undefined): MusicSourceAccount | null {
  const profile = state ? profileOf(state) : null;
  if (!profile) return null;
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  const vip = typeof profile.subscribed === 'boolean' ? profile.subscribed : null;
  return { nickname: name || null, vip };
}

function readProfile(value: unknown): Profile | null {
  if (!isRecord(value) || typeof value.storefront !== 'string' || !value.storefront) return null;
  return value;
}

/** 没有文件、内容损坏或残留旧网页明文令牌时按未登录处理；读不出时抛错 */
async function readState(path: string): Promise<State> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return null;
    throw new MusicError('settings-unavailable');
  }
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) return null;
    // 旧版网页登录残留的明文 token 不再沿用
    if (typeof value.token === 'string') return null;
    if (value.state === 'signed-in') {
      const profile = readProfile(value.profile);
      return profile ? { profile } : null;
    }
    return value.expired === true || value.state === 'expired' ? { expired: true } : null;
  } catch {
    return null;
  }
}

async function hasNativeFiles(directory: string): Promise<boolean> {
  try {
    const names = await readdir(join(directory, NATIVE_DIR));
    return names.some((name) => name !== '.vault-key' && !name.endsWith('.tmp'));
  } catch {
    return false;
  }
}

/**
 * 协调 Apple 原生设备登录的状态与摘要缓存。
 * 敏感凭据与设备密钥由 Go WASM 经 DPAPI 加密保存在 `native/` 目录，这里只存非敏感摘要供启动同步读取
 */
export function startAppleAccount(host: AppleHost, directory: string, onChange?: () => void) {
  const path = join(directory, STATE_FILE);
  let state: State | undefined;
  /** 登录、退出或换号时中止，用旧登录发出的请求随之取消 */
  let session = new AbortController();
  let changing: Promise<unknown> = Promise.resolve();
  let refreshSerial = 0;
  let checkAfter = 0;
  let checking:
    | {
        operation: string;
        stop: AbortController;
        deadline: AbortSignal;
        task: Promise<boolean>;
        readers: number;
      }
    | undefined;

  async function load(): Promise<State> {
    if (state === undefined) {
      const found = await readState(path);
      if (state === undefined) state = found;
    }
    return state;
  }

  async function save(next: State): Promise<void> {
    try {
      if (!next) {
        await rm(path, { force: true });
        return;
      }
      const payload = 'profile' in next ? { state: 'signed-in', profile: next.profile } : next;
      await writeFile(`${path}.tmp`, JSON.stringify(payload), { mode: 0o600 });
      await rename(`${path}.tmp`, path);
    } catch {
      throw new MusicError('settings-unavailable');
    }
  }

  function change<T>(job: () => Promise<T>): Promise<T> {
    const result = changing.then(job);
    changing = result.catch(() => {});
    return result;
  }

  function sessionChanged(reason: 'cancelled' | 'authentication'): void {
    refreshSerial += 1;
    checkAfter = 0;
    checking = undefined;
    const previous = session;
    session = new AbortController();
    previous.abort(new MusicError(reason));
    onChange?.();
  }

  async function replace(next: State): Promise<void> {
    await save(next);
    state = next;
    sessionChanged('cancelled');
  }

  /** 原生查询不占登录队列，只把结果的提交与登录、退出串行化 */
  async function refreshAccount(signal: AbortSignal, operation?: string): Promise<State> {
    if (signal.aborted) throw new MusicError('cancelled');
    const mine = ++refreshSerial;
    const scope = AbortSignal.any([session.signal, signal]);
    const current = await load();
    const ensureCurrent = () => {
      if (mine !== refreshSerial && !signal.aborted) report(operation, '丢弃旧刷新');
      if (scope.aborted || mine !== refreshSerial) throw new MusicError('cancelled');
    };
    ensureCurrent();
    if (!profileOf(current)) {
      const exists = await hasNativeFiles(directory);
      ensureCurrent();
      if (!exists) return current;
    }
    const raw = await host.call('native-account', { refresh: true }, scope);
    ensureCurrent();
    const next = applyAccountReply(raw);
    return change(async () => {
      ensureCurrent();
      const signedIn = profileOf(next) !== null;
      // 自动复核只确认登录状态，避免用缺少昵称或订阅信息的简略答复覆盖已有资料
      if (operation !== undefined && signedIn) return next;
      const changed = (profileOf(current) !== null) !== signedIn;
      state = next;
      await save(next).catch(() => report(operation, '摘要保存失败'));
      if (changed) sessionChanged(signedIn ? 'cancelled' : 'authentication');
      if (changed && operation === undefined) report(operation, summaryOf(next).state);
      return next;
    });
  }

  /** 单个业务接口的 authentication 不能代表整个登录失效 */
  function checkSession(
    operation: string,
    snapshot: Profile,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (signal.aborted || profileOf(state ?? null) !== snapshot) return Promise.resolve(false);
    if (!checking) {
      if (Date.now() < checkAfter) return Promise.resolve(false);
      const stop = new AbortController();
      const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
      report(operation, '认证失败，复核登录状态');
      const task = refreshAccount(AbortSignal.any([stop.signal, timeout]), operation)
        .then((next) => {
          report(operation, summaryOf(next).state);
          return profileOf(next) !== null;
        })
        .catch((error: unknown) => {
          if (stop.signal.aborted) return false;
          if (error instanceof MusicError && error.code === 'cancelled')
            report(operation, '复核已取消');
          else {
            const code =
              error instanceof MusicError && MUSIC_FAILURE_CODES.includes(error.code)
                ? error.code
                : 'unknown';
            report(operation, `复核失败，保留登录 原因=${code}`);
          }
          return false;
        })
        .finally(() => {
          if (checking?.stop !== stop) return;
          checking = undefined;
          checkAfter = Date.now() + CHECK_COOLDOWN_MS;
        });
      checking = { operation, stop, deadline: timeout, task, readers: 0 };
    }

    const shared = checking;
    // 队列中还可能有登录操作。即使原生请求已返回，播放也不等待登录完成
    const wait = AbortSignal.any([signal, shared.deadline]);
    shared.readers += 1;
    return new Promise<boolean>((resolve) => {
      const cancel = () => {
        shared.readers -= 1;
        if (!shared.readers && checking === shared) {
          checking = undefined;
          if (shared.deadline.aborted) {
            checkAfter = Date.now() + CHECK_COOLDOWN_MS;
            report(shared.operation, '复核超时，保留登录');
          }
          shared.stop.abort();
        }
        resolve(false);
      };
      wait.addEventListener('abort', cancel, { once: true });
      void shared.task.then((valid) => {
        wait.removeEventListener('abort', cancel);
        resolve(valid);
      });
    });
  }

  /** 确认登录有效后只重试一次媒体读取，设备管理等操作不自动重复 */
  async function call(
    operation: string,
    input: object,
    signal: AbortSignal,
    answerTimeoutMs?: number,
    discard?: (data: unknown) => void,
  ): Promise<unknown> {
    const scope = AbortSignal.any([signal, session.signal]);
    const current = profileOf(await load());
    if (scope.aborted) throw new MusicError('cancelled');
    if (!current) throw new MusicError('authentication');
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await host.call(operation, input, scope, answerTimeoutMs, discard);
        if (scope.aborted) {
          discard?.(result);
          throw new MusicError('cancelled');
        }
        return result;
      } catch (error) {
        if (scope.aborted) throw new MusicError('cancelled');
        if (attempt || !(error instanceof MusicError) || error.code !== 'authentication')
          throw error;
        const valid = await checkSession(operation, current, scope);
        if (signal.aborted) throw new MusicError('cancelled');
        if (scope.aborted && scope.reason instanceof MusicError) throw scope.reason;
        if (!valid || scope.aborted || !PLAYBACK_READS.has(operation)) throw error;
      }
    }
  }

  function applyAccountReply(raw: unknown): State {
    if (!isRecord(raw) || typeof raw.state !== 'string') throw new MusicError('invalid-upstream');
    if (raw.state === 'signed-out') return null;
    if (raw.state === 'expired') return { expired: true };
    if (raw.state === 'signed-in') {
      const profile = readProfile(raw.profile);
      if (!profile) throw new MusicError('invalid-upstream');
      return { profile };
    }
    throw new MusicError('invalid-upstream');
  }

  return {
    call,

    /** 启动时预读本机摘要，不启 Worker、不联网 */
    async ready(): Promise<void> {
      const initial = await load().catch(() => undefined);
      if (initial && 'expired' in initial) report(undefined, '启动时读到过期摘要');
    },

    /** 供 `platforms()` 同步读取当前账号摘要；未登录或尚未载入时返回 null */
    sourceAccount(): MusicSourceAccount | null {
      return sourceAccountOf(state);
    },

    /** `refresh` 为真且本机存在原生凭据时向 Apple 重读账号摘要；未登录时不启动 Worker */
    async account(refresh: boolean, signal: AbortSignal): Promise<AppleAccountState> {
      return summaryOf(refresh ? await refreshAccount(signal) : await load());
    },

    /** 使用 Apple ID 与密码发起原生设备登录；遇双重认证返回 `needs-2fa` 与 `loginId` */
    loginStart(
      username: string,
      password: string,
      signal: AbortSignal,
    ): Promise<AppleLoginStartResult> {
      return change(async () => {
        const raw = await host.call(
          'native-login-start',
          { username, password },
          signal,
          LOGIN_TIMEOUT_MS,
        );
        if (!isRecord(raw) || typeof raw.status !== 'string')
          throw new MusicError('invalid-upstream');
        if (raw.status === 'invalid-credentials') return { status: 'invalid-credentials' };
        if (raw.status === 'needs-2fa' && typeof raw.loginId === 'string' && raw.loginId)
          return { status: 'needs-2fa', loginId: raw.loginId };
        if (raw.status === 'signed-in') {
          const profile = readProfile(raw.profile);
          if (!profile) throw new MusicError('invalid-upstream');
          await replace({ profile });
          return { status: 'signed-in', profile };
        }
        throw new MusicError('invalid-upstream');
      });
    },

    /** 提交 6 位双重认证验证码完成登录 */
    login2FA(loginId: string, code: string, signal: AbortSignal): Promise<AppleLogin2FAResult> {
      return change(async () => {
        const raw = await host.call(
          'native-login-2fa',
          { loginId, code },
          signal,
          LOGIN_TIMEOUT_MS,
        );
        if (!isRecord(raw) || typeof raw.status !== 'string')
          throw new MusicError('invalid-upstream');
        if (raw.status === 'invalid-2fa')
          return {
            status: 'invalid-2fa',
            loginId: typeof raw.loginId === 'string' ? raw.loginId : loginId,
          };
        if (raw.status === 'session-expired' || raw.status === 'invalid-credentials')
          return { status: raw.status };
        if (raw.status === 'signed-in') {
          const profile = readProfile(raw.profile);
          if (!profile) throw new MusicError('invalid-upstream');
          await replace({ profile });
          return { status: 'signed-in', profile };
        }
        throw new MusicError('invalid-upstream');
      });
    },

    /** 取消待完成的双重认证流程并立即抹除内存凭据 */
    async loginCancel(
      loginId: string,
      signal: AbortSignal,
    ): Promise<{ readonly cancelled: boolean }> {
      const raw = await host.call('native-login-cancel', { loginId }, signal);
      return { cancelled: isRecord(raw) && raw.cancelled === true };
    },

    /** 删除本机摘要与加密原生设备凭据，取消所有在途请求 */
    logout(): Promise<AppleAccountState> {
      return change(async () => {
        const hadNative =
          profileOf(await load().catch(() => null)) !== null || (await hasNativeFiles(directory));
        await replace(null);
        if (hadNative) {
          await host
            .call('native-logout', {}, AbortSignal.timeout(LOGOUT_TIMEOUT_MS))
            .catch(() => {});
          await rm(join(directory, NATIVE_DIR), { recursive: true, force: true }).catch(() => {});
        }
        return summaryOf(null);
      });
    },

    /** 查询当前 Apple ID 已占用的远程设备名额（上限 10 台） */
    async deviceSlots(signal: AbortSignal): Promise<unknown> {
      return call('native-slots', {}, signal);
    },

    /** 按 GUID 解绑一个远程设备名额 */
    async removeDeviceSlot(guid: string, signal: AbortSignal): Promise<unknown> {
      return call('native-slot-remove', { guid }, signal);
    },
  };
}

export type AppleAccount = ReturnType<typeof startAppleAccount>;

/** 只有账号不可用时才清空其他曲目和画质的缓存 */
export function lostAppleLogin(
  account: Pick<AppleAccount, 'sourceAccount'>,
  error: unknown,
): boolean {
  return (
    error instanceof MusicError &&
    error.code === 'authentication' &&
    account.sourceAccount() === null
  );
}
