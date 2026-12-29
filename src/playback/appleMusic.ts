import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { isRecord } from '../server/musicObjects.ts';
import { startAppleLibrary, type AppleLibrary } from './appleLibrary.ts';
import { MusicClientError, type MusicClient } from './musicClient.ts';
import type { MusicComponentsService } from './musicComponents.ts';

/** 模块的包名 */
export const APPLE_MODULE = 'apple';
/** 原生设备登录包含首次设备置备，前端超时留出宽裕余量 */
const LOGIN_TIMEOUT_MS = 70_000;

export interface AppleProfile {
  /** 账号所在的地区，两个字母 */
  readonly storefront: string;
  /** 没有公开资料时为 null */
  readonly name: string | null;
  readonly avatar: string | null;
  /** 有没有生效的订阅，没有取到时为 null */
  readonly subscribed: boolean | null;
}

export type AppleAccount =
  /** 还没读到，或读取失败 */
  | { readonly status: 'unknown' }
  | { readonly status: 'signed-out' | 'expired' }
  | { readonly status: 'signed-in'; readonly profile: AppleProfile };

export type AppleLoginStartResult =
  | { readonly status: 'signed-in'; readonly profile: AppleProfile }
  | { readonly status: 'needs-2fa'; readonly loginId: string }
  | { readonly status: 'invalid-credentials' };

export type AppleLogin2FAResult =
  | { readonly status: 'signed-in'; readonly profile: AppleProfile }
  | { readonly status: 'invalid-2fa'; readonly loginId: string }
  | { readonly status: 'session-expired' | 'invalid-credentials' };

export interface AppleDeviceSlot {
  readonly guid: string;
  readonly deviceName: string;
  readonly productName: string;
  readonly registerDate: string;
  readonly removable: boolean;
  readonly daysRemaining: string;
  readonly isCurrentDevice: boolean;
}

export interface AppleDeviceSlots {
  readonly total: number;
  readonly limit: number;
  readonly removableCount: number;
  readonly lockedCount: number;
  readonly atLimit: boolean;
  readonly slots: readonly AppleDeviceSlot[];
}

export interface AppleMusicService {
  /** 装了 Apple Music 模块。没装时不发任何请求 */
  readonly installed: Atom<boolean>;
  readonly account: Atom<AppleAccount>;
  /** 账号的媒体库 */
  readonly library: AppleLibrary;
  /** 向 Apple 重读账号资料；没有登录时不联网 */
  refresh(): void;
  /** 以 Apple ID 与密码发起原生设备登录 */
  loginStart(
    username: string,
    password: string,
    signal: AbortSignal,
  ): Promise<AppleLoginStartResult>;
  /** 提交 6 位双重认证验证码完成登录 */
  login2FA(loginId: string, code: string, signal: AbortSignal): Promise<AppleLogin2FAResult>;
  /** 取消待完成的双重认证流程 */
  loginCancel(loginId: string): Promise<void>;
  /** 查询当前账号已绑定的授权设备列表 */
  deviceSlots(signal: AbortSignal): Promise<AppleDeviceSlots>;
  /** 按 GUID 移除一台已绑定的授权设备 */
  removeDeviceSlot(guid: string, signal: AbortSignal): Promise<void>;
  logout(): Promise<void>;
  /** 执行模块的一项操作，`read` 校验答复，答 null 表示读不出 */
  ask<T>(
    operation: string,
    input: object,
    read: (data: unknown) => T | null,
    signal?: AbortSignal,
  ): Promise<T>;
  dispose(): void;
}

export const appleMusicKey = serviceKey<AppleMusicService>('appleMusic');

/** 最多等 `ms` 毫秒，过时或 `signal` 中止时拒绝；请求本身不取消，照样做完 */
export const answerWithin = <T>(
  request: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const giveUp = () => reject(new Error('没有在时限内答复'));
    if (signal?.aborted) giveUp();
    const timer = setTimeout(giveUp, ms);
    signal?.addEventListener('abort', giveUp, { once: true });
    void request.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', giveUp);
    });
  });

/** 能取官方歌词的账号所在的地区：已登录，且没有得知订阅已停；没有时为 null */
export const appleLyricsStorefront = (account: AppleAccount): string | null =>
  account.status === 'signed-in' && account.profile.subscribed !== false
    ? account.profile.storefront
    : null;

/** 把图片地址模板换成边长 `size` 的方图；不是模板时答 null */
export function appleImageUrl(image: unknown, size: number): string | null {
  const url = isRecord(image) ? image.url : null;
  return typeof url === 'string' && url.startsWith('https://') && url.endsWith('/{w}x{h}{c}.{f}')
    ? url.replace('{w}x{h}{c}.{f}', `${size}x${size}bb.webp`)
    : null;
}

function readAppleProfile(value: unknown): AppleProfile | null {
  if (!isRecord(value) || typeof value.storefront !== 'string' || !value.storefront) return null;
  return {
    storefront: value.storefront,
    name: typeof value.name === 'string' ? value.name : null,
    avatar: appleImageUrl(value.avatar, 64),
    subscribed: typeof value.subscribed === 'boolean' ? value.subscribed : null,
  };
}

export function readAppleAccount(value: unknown): AppleAccount | null {
  if (!isRecord(value)) return null;
  if (value.state === 'signed-out' || value.state === 'expired') return { status: value.state };
  if (value.state !== 'signed-in') return null;
  const profile = readAppleProfile(value.profile);
  return profile ? { status: 'signed-in', profile } : null;
}

export function readAppleLoginStart(value: unknown): AppleLoginStartResult | null {
  if (!isRecord(value) || typeof value.status !== 'string') return null;
  if (value.status === 'invalid-credentials') return { status: 'invalid-credentials' };
  if (value.status === 'needs-2fa' && typeof value.loginId === 'string' && value.loginId)
    return { status: 'needs-2fa', loginId: value.loginId };
  if (value.status === 'signed-in') {
    const profile = readAppleProfile(value.profile);
    return profile ? { status: 'signed-in', profile } : null;
  }
  return null;
}

export function readAppleLogin2FA(value: unknown): AppleLogin2FAResult | null {
  if (!isRecord(value) || typeof value.status !== 'string') return null;
  if (value.status === 'session-expired' || value.status === 'invalid-credentials')
    return { status: value.status };
  if (value.status === 'invalid-2fa' && typeof value.loginId === 'string' && value.loginId)
    return { status: 'invalid-2fa', loginId: value.loginId };
  if (value.status === 'signed-in') {
    const profile = readAppleProfile(value.profile);
    return profile ? { status: 'signed-in', profile } : null;
  }
  return null;
}

function readAppleDeviceSlot(value: unknown): AppleDeviceSlot | null {
  if (!isRecord(value) || typeof value.guid !== 'string' || !value.guid) return null;
  return {
    guid: value.guid,
    deviceName: typeof value.deviceName === 'string' ? value.deviceName : '',
    productName: typeof value.productName === 'string' ? value.productName : '',
    registerDate: typeof value.registerDate === 'string' ? value.registerDate : '',
    removable: value.removable === true,
    daysRemaining: typeof value.daysRemaining === 'string' ? value.daysRemaining : '',
    isCurrentDevice: value.isCurrentDevice === true,
  };
}

export function readAppleDeviceSlots(value: unknown): AppleDeviceSlots | null {
  if (
    !isRecord(value) ||
    typeof value.total !== 'number' ||
    typeof value.limit !== 'number' ||
    typeof value.removableCount !== 'number' ||
    typeof value.lockedCount !== 'number' ||
    typeof value.atLimit !== 'boolean' ||
    !Array.isArray(value.slots)
  )
    return null;
  const slots: AppleDeviceSlot[] = [];
  for (const item of value.slots) {
    const slot = readAppleDeviceSlot(item);
    if (!slot) return null;
    slots.push(slot);
  }
  return {
    total: value.total,
    limit: value.limit,
    removableCount: value.removableCount,
    lockedCount: value.lockedCount,
    atLimit: value.atLimit,
    slots,
  };
}

/**
 * Apple Music 模块在页面这边的一份状态。每次连上后端时重读装了哪些模块，装了才读账号。
 * 加密凭据只由后端保管，页面只在提交表单时传递一次
 */
export function startAppleMusic(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'apple'>;
    readonly components: Pick<MusicComponentsService, 'state' | 'refresh'>;
    /** 后端的端口，断开时为 null */
    readonly port: Atom<number | null>;
  },
): AppleMusicService {
  const { client, components, port } = deps;
  const account = atom<AppleAccount>({ status: 'unknown' });
  const lifetime = new AbortController();
  let latest = 0;
  const installed = atom((get) => {
    const state = get(components.state);
    return (
      state.status === 'ready' &&
      state.components.some((item) => item.name === APPLE_MODULE && item.phase === 'installed')
    );
  });

  function applyAccount(next: AppleAccount): void {
    latest += 1;
    if (!lifetime.signal.aborted) store.set(account, next);
  }

  async function read(refresh: boolean): Promise<void> {
    if (!store.get(installed)) return;
    const mine = ++latest;
    try {
      const next = await client.apple(
        'account',
        refresh ? { refresh: true } : {},
        readAppleAccount,
        { signal: lifetime.signal },
      );
      if (mine === latest && !lifetime.signal.aborted) store.set(account, next);
    } catch {
      // 读不到时保持原样，下次再读
    }
  }

  async function ask<T>(
    operation: string,
    input: object,
    readAnswer: (data: unknown) => T | null,
    signal?: AbortSignal,
  ): Promise<T> {
    try {
      return await client.apple(operation, input, readAnswer, { signal });
    } catch (error) {
      // 登录在途中失效：重读一次，界面随之显示已过期
      if (error instanceof MusicClientError && error.code === 'authentication') void read(false);
      throw error;
    }
  }

  const follow = () => {
    if (store.get(installed)) {
      void read(false);
      return;
    }
    latest += 1;
    // 读到了安装状态而没有这个模块：登录信息已随它删除
    const known = store.get(components.state).status === 'ready';
    store.set(account, { status: known ? 'signed-out' : 'unknown' });
  };
  const connected = () => {
    if (store.get(port) !== null) components.refresh();
  };
  const offs = [store.sub(installed, follow), store.sub(port, connected)];
  follow();
  connected();

  return {
    installed,
    account,
    library: startAppleLibrary(store, { ask, account, signal: lifetime.signal }),
    refresh: () => void read(true),
    async loginStart(username, password, signal) {
      const result = await client.apple(
        'login-start',
        { username, password },
        readAppleLoginStart,
        { signal, timeoutMs: LOGIN_TIMEOUT_MS },
      );
      if (result.status === 'signed-in')
        applyAccount({ status: 'signed-in', profile: result.profile });
      return result;
    },
    async login2FA(loginId, code, signal) {
      const result = await client.apple('login-2fa', { loginId, code }, readAppleLogin2FA, {
        signal,
        timeoutMs: LOGIN_TIMEOUT_MS,
      });
      if (result.status === 'signed-in')
        applyAccount({ status: 'signed-in', profile: result.profile });
      return result;
    },
    async loginCancel(loginId) {
      await client
        .apple('login-cancel', { loginId }, () => true, { signal: lifetime.signal })
        .catch(() => {});
    },
    deviceSlots: (signal) => ask('slots', {}, readAppleDeviceSlots, signal),
    async removeDeviceSlot(guid, signal) {
      await ask(
        'slot-remove',
        { guid },
        (raw) => (isRecord(raw) && raw.removed === true ? true : null),
        signal,
      );
    },
    async logout() {
      const next = await client.apple('logout', {}, readAppleAccount, {
        signal: lifetime.signal,
      });
      applyAccount(next);
    },
    ask,
    dispose() {
      lifetime.abort();
      for (const off of offs) off();
    },
  };
}
