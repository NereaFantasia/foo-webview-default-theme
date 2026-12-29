import { MusicClientError } from '../../src/playback/musicClient.ts';

const APPLE_PROFILE = { storefront: 'cn', name: null, avatar: null, subscribed: true };

/** 试验页用的 Apple Music 原生登录、双重认证与授权设备列表替身 */
export function createAppleHarness(log: (entry: unknown) => void) {
  let signedIn = false;
  let slots = [
    {
      guid: 'GUID-CURRENT',
      deviceName: 'Windows PC',
      productName: 'Windows',
      registerDate: '2026-12-26',
      removable: false,
      daysRemaining: '30 days remaining',
      isCurrentDevice: true,
    },
    {
      guid: 'GUID-OLD',
      deviceName: '旧电脑',
      productName: 'Windows',
      registerDate: '2025-05-01',
      removable: true,
      daysRemaining: '',
      isCurrentDevice: false,
    },
  ];

  return async function apple<T>(
    operation: string,
    input: object,
    read: (data: unknown) => T | null,
  ): Promise<T> {
    log({ kind: `apple-${operation}`, ...input });
    let raw: unknown;
    if (operation === 'login-start') {
      const record = input as { username?: string; password?: string };
      if (record.password === 'wrong') raw = { status: 'invalid-credentials' };
      else if (record.password === 'limit') throw new MusicClientError('license-refused');
      else if (record.password === 'need2fa') raw = { status: 'needs-2fa', loginId: 'login-1' };
      else {
        signedIn = true;
        raw = { status: 'signed-in', profile: APPLE_PROFILE };
      }
    } else if (operation === 'login-2fa') {
      const record = input as { loginId?: string; code?: string };
      if (record.code === '123456') {
        signedIn = true;
        raw = { status: 'signed-in', profile: APPLE_PROFILE };
      } else {
        raw = { status: 'invalid-2fa', loginId: record.loginId ?? 'login-1' };
      }
    } else if (operation === 'login-cancel') {
      raw = { cancelled: true };
    } else if (operation === 'slots') {
      const removableCount = slots.filter((item) => item.removable).length;
      raw = {
        total: slots.length,
        limit: 10,
        removableCount,
        lockedCount: slots.length - removableCount,
        atLimit: slots.length >= 10,
        slots,
      };
    } else if (operation === 'slot-remove') {
      const record = input as { guid?: string };
      slots = slots.filter((item) => item.guid !== record.guid);
      raw = { removed: true };
    } else {
      if (operation === 'logout') signedIn = false;
      raw = signedIn ? { state: 'signed-in', profile: APPLE_PROFILE } : { state: 'signed-out' };
    }
    const value = read(raw);
    if (value === null) throw new MusicClientError('invalid-response');
    return value;
  };
}
