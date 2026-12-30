import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicFailureCode } from '../../../src/server/musicProtocol.ts';
import { startAppleAccount } from '../appleAccount.ts';

const PROFILE = { storefront: 'cn', name: '小明', avatar: null, subscribed: true };
const OTHER_PROFILE = { storefront: 'us', name: '小红', avatar: null, subscribed: true };
const SIGNED_IN = { state: 'signed-in', profile: PROFILE };
const never = new AbortController().signal;

const directories: string[] = [];
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function stateDirectory() {
  const path = mkdtempSync(join(tmpdir(), 'theme-apple-account-'));
  directories.push(path);
  return path;
}

type Answer = (input: unknown, signal: AbortSignal) => unknown;
const fails = (code: MusicFailureCode) => () => Promise.reject(new MusicError(code));
/** 直到被取消才结束 */
const hangs: Answer = (_input, signal) =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new MusicError('cancelled')));
  });

/** `answers` 按操作名给出 Apple 程序的答复，未指定的默认按原生登录或摘要成功处理 */
function setup(
  answers: Record<string, Answer> = {},
  directory = stateDirectory(),
  onChange?: () => void,
) {
  const calls: { operation: string; input: unknown }[] = [];
  const account = startAppleAccount(
    {
      call: async (operation, input, signal) => {
        if (signal.aborted) throw new MusicError('cancelled');
        calls.push({ operation, input });
        if (answers[operation]) return answers[operation](input, signal);
        if (operation === 'native-login-start' || operation === 'native-login-2fa')
          return { status: 'signed-in', profile: PROFILE };
        if (operation === 'native-account') return SIGNED_IN;
        if (operation === 'native-logout') return { state: 'signed-out' };
        return '资料';
      },
      dispose: () => Promise.resolve(),
    },
    directory,
    onChange,
  );
  const file = join(directory, 'account.json');
  return {
    account,
    calls,
    directory,
    file,
    stored: (): unknown => JSON.parse(readFileSync(file, 'utf8')),
  };
}

async function signedIn(answers: Record<string, Answer> = {}, onChange?: () => void) {
  const directory = stateDirectory();
  mkdirSync(join(directory, 'native'), { recursive: true });
  writeFileSync(join(directory, 'native', 'session.dat'), 'encrypted');
  await setup({}, directory).account.loginStart('user@example.com', 'secret', never);
  return setup(answers, directory, onChange);
}

describe('Apple 原生账号', () => {
  it('未登录且无原生目录文件时，读状态与刷新都不启动程序', async () => {
    const { account, calls } = setup();
    await expect(account.account(false, never)).resolves.toEqual({ state: 'signed-out' });
    await expect(account.account(true, never)).resolves.toEqual({ state: 'signed-out' });
    expect(calls).toEqual([]);
  });

  it('登录后仅存非敏感摘要，重启后仍在且不附带明文令牌', async () => {
    const { account, directory, file } = setup();
    await expect(account.loginStart('user@example.com', 'secret', never)).resolves.toEqual({
      status: 'signed-in',
      profile: PROFILE,
    });
    expect(readFileSync(file, 'utf8')).not.toContain('secret');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(SIGNED_IN);

    const next = setup({ library: () => '资料' }, directory);
    await expect(next.account.account(false, never)).resolves.toEqual(SIGNED_IN);
    expect(next.calls).toEqual([]);
    await expect(next.account.call('library', { kind: 'songs' }, never)).resolves.toBe('资料');
    expect(next.calls).toEqual([{ operation: 'library', input: { kind: 'songs' } }]);
  });

  it('支持双重认证两步登录、验证码错误重试与取消会话', async () => {
    let changes = 0;
    const { account, calls } = setup(
      {
        'native-login-start': () => ({ status: 'needs-2fa', loginId: 'login-1' }),
        'native-login-2fa': (input) => {
          const code = (input as { code: string }).code;
          return code === '123456'
            ? { status: 'signed-in', profile: PROFILE }
            : { status: 'invalid-2fa', loginId: 'login-1' };
        },
        'native-login-cancel': () => ({ cancelled: true }),
      },
      stateDirectory(),
      () => {
        changes += 1;
      },
    );

    await expect(account.loginStart('user@example.com', 'secret', never)).resolves.toEqual({
      status: 'needs-2fa',
      loginId: 'login-1',
    });
    expect(changes).toBe(0);
    await expect(account.account(false, never)).resolves.toEqual({ state: 'signed-out' });

    await expect(account.login2FA('login-1', '000000', never)).resolves.toEqual({
      status: 'invalid-2fa',
      loginId: 'login-1',
    });
    expect(changes).toBe(0);

    await expect(account.loginCancel('login-1', never)).resolves.toEqual({ cancelled: true });
    await expect(account.login2FA('login-1', '123456', never)).resolves.toEqual({
      status: 'signed-in',
      profile: PROFILE,
    });
    expect(changes).toBe(1);
    expect(account.sourceAccount()).toEqual({ nickname: '小明', vip: true });
    expect(calls.map(({ operation }) => operation)).toEqual([
      'native-login-start',
      'native-login-2fa',
      'native-login-cancel',
      'native-login-2fa',
    ]);
  });

  it('账号密码错误或设备满额时登录失败，原有的登录不变', async () => {
    const { account, stored } = await signedIn({
      'native-login-start': () => ({ status: 'invalid-credentials' }),
    });
    await expect(account.loginStart('other@example.com', 'wrong', never)).resolves.toEqual({
      status: 'invalid-credentials',
    });
    await expect(account.account(false, never)).resolves.toEqual(SIGNED_IN);
    expect(stored()).toEqual(SIGNED_IN);

    const limited = await signedIn({ 'native-login-start': fails('license-refused') });
    await expect(
      limited.account.loginStart('other@example.com', 'pw', never),
    ).rejects.toMatchObject({ code: 'license-refused' });
    await expect(limited.account.account(false, never)).resolves.toEqual(SIGNED_IN);
  });

  it.each([
    ['不是 JSON', '{'],
    ['残留旧网页明文令牌', JSON.stringify({ token: '0.legacy-token', profile: PROFILE })],
    ['缺少地区字段', JSON.stringify({ state: 'signed-in', profile: { name: '无地区' } })],
  ])('保存的内容%s时按未登录处理', async (_name, text) => {
    const { account, calls, file } = setup();
    writeFileSync(file, text);
    await expect(account.account(false, never)).resolves.toEqual({ state: 'signed-out' });
    await expect(account.call('library', {}, never)).rejects.toMatchObject({
      code: 'authentication',
    });
    expect(calls).toEqual([]);
  });

  it('读不出保存的内容时报错，不当作没有登录；能读出后恢复', async () => {
    const { account, directory, file } = await signedIn();
    const text = readFileSync(file, 'utf8');
    rmSync(file);
    mkdirSync(file);
    const failure = { code: 'settings-unavailable' };
    await expect(account.account(false, never)).rejects.toMatchObject(failure);
    await expect(account.call('library', {}, never)).rejects.toMatchObject(failure);
    rmSync(file, { recursive: true });
    writeFileSync(join(directory, 'account.json'), text);
    await expect(account.account(false, never)).resolves.toEqual(SIGNED_IN);
  });

  it('业务认证失败后由原生会话确认过期，通知外部并在重启后保持过期', async () => {
    let changes = 0;
    const { account, calls, directory, file } = await signedIn(
      { library: fails('authentication'), 'native-account': () => ({ state: 'expired' }) },
      () => {
        changes += 1;
      },
    );
    await expect(account.call('library', {}, never)).rejects.toMatchObject({
      code: 'authentication',
    });
    expect(changes).toBe(1);
    expect(account.sourceAccount()).toBeNull();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ expired: true });

    const asked = calls.length;
    await expect(account.call('library', {}, never)).rejects.toMatchObject({
      code: 'authentication',
    });
    expect(calls).toHaveLength(asked);
    await expect(setup({}, directory).account.account(false, never)).resolves.toEqual({
      state: 'expired',
    });
  });

  it('单项认证失败不清空账号，原生复核不完整时仍保留原有资料和后续播放', async () => {
    const { account, stored, directory } = await signedIn({
      library: fails('authentication'),
      'native-account': () => ({ state: 'signed-in', profile: { storefront: 'cn' } }),
      'audio-stream': () => '下一首可读',
    });
    await expect(account.call('library', {}, never)).rejects.toMatchObject({
      code: 'authentication',
    });
    expect(stored()).toEqual(SIGNED_IN);
    expect(account.sourceAccount()).toEqual({ nickname: '小明', vip: true });
    await expect(account.call('audio-stream', {}, never)).resolves.toBe('下一首可读');
    await expect(setup({}, directory).account.account(false, never)).resolves.toEqual(SIGNED_IN);
  });

  it.each([
    'authentication',
    'upstream-unavailable',
    'rate-limited',
    'timeout',
    'settings-unavailable',
  ] as const)('原生复核返回 %s 时保留登录，主动刷新仍能确认真正失效', async (code) => {
    let confirmed = false;
    const { account, stored } = await signedIn({
      lyrics: fails('authentication'),
      'native-account': () => (confirmed ? { state: 'expired' } : fails(code)()),
    });
    await expect(account.call('lyrics', {}, never)).rejects.toMatchObject({
      code: 'authentication',
    });
    await expect(account.account(false, never)).resolves.toEqual(SIGNED_IN);
    expect(stored()).toEqual(SIGNED_IN);
    confirmed = true;
    await expect(account.account(true, never)).resolves.toEqual({ state: 'expired' });
    expect(stored()).toEqual({ expired: true });
  });

  it('复核通过后只重试一次媒体读取，设备解绑不自动重复执行', async () => {
    let denied = true;
    const { account, stored } = await signedIn({
      'audio-stream': () => {
        if (denied) {
          denied = false;
          throw new MusicError('authentication');
        }
        return '原曲可读';
      },
    });
    await expect(account.call('audio-stream', {}, never)).resolves.toBe('原曲可读');
    expect(stored()).toEqual(SIGNED_IN);
    let revoked = false;
    const device = await signedIn({
      'native-slot-remove': () => {
        if (revoked) return { removed: true };
        revoked = true;
        throw new MusicError('authentication');
      },
    });
    await expect(device.account.removeDeviceSlot('device', never)).rejects.toMatchObject({
      code: 'authentication',
    });
    expect(device.stored()).toEqual(SIGNED_IN);
  });

  it('认证错误连续出现时合并复核，取消一位读者不影响另一位', async () => {
    let confirm!: (value: unknown) => void;
    const checking = new Promise<unknown>((resolve) => {
      confirm = resolve;
    });
    let restored = false;
    let available = true;
    const { account, calls, stored } = await signedIn({
      'native-account': () => {
        if (!available) return { state: 'expired' };
        available = false;
        return checking;
      },
      'mv-video-stream': () => {
        if (restored) return '画面已恢复';
        throw new MusicError('authentication');
      },
      'audio-stream': fails('authentication'),
    });
    await account.ready();
    const stop = new AbortController();
    const first = account.call('audio-stream', {}, stop.signal).catch((e: unknown) => e);
    const later = account.call('mv-video-stream', {}, never).catch((e: unknown) => e);
    await expect.poll(() => calls.some((item) => item.operation === 'native-account')).toBe(true);
    stop.abort();
    expect(await first).toMatchObject({ code: 'cancelled' });
    restored = true;
    confirm(SIGNED_IN);
    expect(await later).toBe('画面已恢复');
    expect(stored()).toEqual(SIGNED_IN);
  });

  it('复核开始后取消最后一项，迟到的过期答复不生效', async () => {
    let finish!: (value: unknown) => void;
    const blocked = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const { account, stored, calls } = await signedIn({
      'native-account': () => blocked,
      'audio-stream': fails('authentication'),
    });
    const stop = new AbortController();
    const pending = account.call('audio-stream', {}, stop.signal).catch((e: unknown) => e);
    await expect.poll(() => calls.some((item) => item.operation === 'native-account')).toBe(true);
    stop.abort();
    finish({ state: 'expired' });
    expect(await pending).toMatchObject({ code: 'cancelled' });
    expect(stored()).toEqual(SIGNED_IN);
    await expect(account.account(false, never)).resolves.toEqual(SIGNED_IN);
  });

  it.each(['登录', '退出'])(
    '自动复核未完成时%s，过期答复与旧请求都不能影响新状态',
    async (action) => {
      let finish!: (value: unknown) => void;
      const held = new Promise<unknown>((resolve) => {
        finish = resolve;
      });
      const { account, calls, directory } = await signedIn({
        'audio-stream': fails('authentication'),
        'native-account': () => held,
        'native-login-start': () => ({ status: 'signed-in', profile: OTHER_PROFILE }),
      });
      const old = account.call('audio-stream', {}, never).catch((error: unknown) => error);
      await expect.poll(() => calls.some((item) => item.operation === 'native-account')).toBe(true);
      if (action === '退出') await account.logout();
      else await account.loginStart('other@example.com', 'pw', never);
      finish({ state: 'expired' });
      expect(await old).toMatchObject({ code: 'cancelled' });
      const expected =
        action === '退出'
          ? { state: 'signed-out' }
          : { state: 'signed-in', profile: OTHER_PROFILE };
      await expect(account.account(false, never)).resolves.toEqual(expected);
      await expect(setup({}, directory).account.account(false, never)).resolves.toEqual(expected);
    },
  );

  it('复核通过后仍被拒绝，不循环重试，也不影响下一首', async () => {
    let denied = 2;
    const { account, stored } = await signedIn({
      'audio-stream': () => {
        if (denied-- > 0) throw new MusicError('authentication');
        return '可读';
      },
    });
    await expect(account.call('audio-stream', { id: '1' }, never)).rejects.toMatchObject({
      code: 'authentication',
    });
    await expect(account.call('audio-stream', { id: '2' }, never)).resolves.toBe('可读');
    expect(stored()).toEqual(SIGNED_IN);
  });

  it('复核冷却期内不反复访问账号，换号后不继承上个账号的冷却', async () => {
    let valid = true;
    const { account, stored } = await signedIn({
      'native-account': () => (valid ? SIGNED_IN : { state: 'expired' }),
      'native-login-start': () => ({ status: 'signed-in', profile: OTHER_PROFILE }),
      recommendations: fails('authentication'),
    });
    const rejected = () =>
      expect(account.call('recommendations', {}, never)).rejects.toMatchObject({
        code: 'authentication',
      });
    await rejected();
    valid = false;
    await rejected();
    expect(stored()).toEqual(SIGNED_IN);
    await account.loginStart('other@example.com', 'pw', never);
    await rejected();
    expect(stored()).toEqual({ expired: true });
  });

  it('账号复核日志只写固定操作、错误分类和结果，不带身份与上游内容', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => {
      warn.mockRestore();
    });
    const denied = () => {
      throw new MusicError('authentication', 'private-token');
    };
    const { account } = await signedIn({
      'unknown-private-op': denied,
      'native-account': () => {
        throw new MusicError('timeout', 'private-account');
      },
    });
    await expect(
      account.call('unknown-private-op', { name: 'not-for-log', id: '12345678123' }, never),
    ).rejects.toMatchObject({ code: 'authentication' });
    const lines = JSON.stringify(warn.mock.calls);
    expect(lines).toContain('other');
    expect(lines).toContain('timeout');
    expect(lines).not.toMatch(/private|not-for-log|12345678123|小明|@example|secret/);
    expect((await account.account(false, never)).state).toBe('signed-in');
  });

  it('无订阅或临时断网失败时保留登录态', async () => {
    const denied = await signedIn({ lyrics: fails('membership-required') });
    await expect(denied.account.call('lyrics', {}, never)).rejects.toMatchObject({
      code: 'membership-required',
    });
    await expect(denied.account.account(false, never)).resolves.toEqual(SIGNED_IN);

    const offline = await signedIn({ library: fails('upstream-unavailable') });
    await expect(offline.account.call('library', {}, never)).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });
    await expect(offline.account.account(false, never)).resolves.toEqual(SIGNED_IN);
  });

  it('退出时先删除本机摘要、取消进行中的请求，再清理原生目录；注销报错也算退出', async () => {
    const existing: boolean[] = [];
    const { account, calls, directory, file } = await signedIn({
      library: hangs,
      'native-logout': () => {
        existing.push(existsSync(file));
        throw new MusicError('upstream-unavailable');
      },
    });
    const pending = account.call('library', {}, never);
    const cancelled = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    await expect.poll(() => calls).toHaveLength(1);

    await expect(account.logout()).resolves.toEqual({ state: 'signed-out' });
    await cancelled;
    expect(existing).toEqual([false]);
    expect(existsSync(join(directory, 'native'))).toBe(false);
    expect(calls.at(-1)).toEqual({ operation: 'native-logout', input: {} });
    await expect(account.call('library', {}, never)).rejects.toMatchObject({
      code: 'authentication',
    });
  });

  it('换号后，用旧账号发出的请求以取消结束', async () => {
    let reject = () => {};
    const { account, calls } = await signedIn({
      library: () =>
        new Promise((_, fail) => {
          reject = () => fail(new MusicError('authentication'));
        }),
      'native-login-start': () => ({ status: 'signed-in', profile: OTHER_PROFILE }),
    });
    const pending = account.call('library', {}, never);
    const cancelled = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    await expect.poll(() => calls).toHaveLength(1);
    await account.loginStart('other@example.com', 'pw', never);
    reject();
    await cancelled;
    await expect(account.account(false, never)).resolves.toEqual({
      state: 'signed-in',
      profile: OTHER_PROFILE,
    });
  });

  it.each(['直接登录', '双重认证', '退出'] as const)(
    '旧刷新晚于%s完成，不得覆盖新状态或重写磁盘',
    async (action) => {
      let finish!: (answer: unknown) => void;
      const held = new Promise<unknown>((resolve) => {
        finish = resolve;
      });
      const next = { status: 'signed-in', profile: OTHER_PROFILE };
      const { account, stored, file, calls, directory } = await signedIn({
        'native-account': () => held,
        'native-login-start': () => next,
        'native-login-2fa': () => next,
      });
      const old = account
        .account(true, never)
        .catch((error: unknown) => (error instanceof MusicError ? error.code : 'unknown'));
      await expect.poll(() => calls.some((item) => item.operation === 'native-account')).toBe(true);
      if (action === '退出') await account.logout();
      else if (action === '双重认证') await account.login2FA('test', '111111', never);
      else await account.loginStart('other@example.com', 'pw', never);
      finish(action === '退出' ? SIGNED_IN : { state: 'expired' });
      const stale = await old;
      const expected =
        action === '退出'
          ? { state: 'signed-out' }
          : { state: 'signed-in', profile: OTHER_PROFILE };
      await expect(account.account(false, never)).resolves.toEqual(expected);
      await expect(setup({}, directory).account.account(false, never)).resolves.toEqual(expected);
      if (action === '退出') expect(existsSync(file)).toBe(false);
      else expect(stored()).toEqual(expected);
      expect(stale).toBe('cancelled');
    },
  );

  it('并行刷新只接受后发的结果，已取消的刷新也不改账号', async () => {
    let finish!: (answer: unknown) => void;
    const held = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    let first = true;
    const { account, stored, calls } = await signedIn({
      'native-account': () => {
        if (!first) return { state: 'signed-in', profile: OTHER_PROFILE };
        first = false;
        return held;
      },
    });
    const old = account.account(true, never).catch(() => null);
    await expect.poll(() => calls.some((item) => item.operation === 'native-account')).toBe(true);
    await account.account(true, never);
    finish({ state: 'expired' });
    await old;
    expect(stored()).toEqual({ state: 'signed-in', profile: OTHER_PROFILE });
    const stop = new AbortController();
    stop.abort();
    await expect(account.account(true, stop.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(stored()).toEqual({ state: 'signed-in', profile: OTHER_PROFILE });
  });

  it('刷新时从原生会话重读摘要并存下，无摘要但存在 native 文件时也可恢复', async () => {
    const changed = { ...PROFILE, subscribed: false };
    const { account, stored } = await signedIn({
      'native-account': () => ({ state: 'signed-in', profile: changed }),
    });
    await expect(account.account(true, never)).resolves.toEqual({
      state: 'signed-in',
      profile: changed,
    });
    expect(stored()).toEqual({ state: 'signed-in', profile: changed });

    const directory = stateDirectory();
    mkdirSync(join(directory, 'native'), { recursive: true });
    writeFileSync(join(directory, 'native', 'session.dat'), 'encrypted');
    const recovered = setup({ 'native-account': () => SIGNED_IN }, directory);
    await expect(recovered.account.account(true, never)).resolves.toEqual(SIGNED_IN);
    expect(recovered.calls).toEqual([{ operation: 'native-account', input: { refresh: true } }]);
  });

  it('ready 预读本机摘要后 sourceAccount 同步返回，设备槽位接口走已登录会话', async () => {
    const { directory } = await signedIn();
    const slots = {
      total: 2,
      limit: 10,
      removableCount: 1,
      lockedCount: 1,
      atLimit: false,
      slots: [],
    };
    const restored = setup(
      {
        'native-slots': () => slots,
        'native-slot-remove': () => ({ removed: true }),
      },
      directory,
    );
    expect(restored.account.sourceAccount()).toBeNull();
    await restored.account.ready();
    expect(restored.account.sourceAccount()).toEqual({ nickname: '小明', vip: true });
    expect(restored.calls).toEqual([]);

    await expect(restored.account.deviceSlots(never)).resolves.toEqual(slots);
    await expect(restored.account.removeDeviceSlot('GUID-1234', never)).resolves.toEqual({
      removed: true,
    });
    expect(restored.calls).toEqual([
      { operation: 'native-slots', input: {} },
      { operation: 'native-slot-remove', input: { guid: 'GUID-1234' } },
    ]);
  });
});
