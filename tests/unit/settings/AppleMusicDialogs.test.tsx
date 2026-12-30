// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import {
  appleMusicKey,
  type AppleDeviceSlots,
  type AppleMusicService,
} from '../../../src/playback/appleMusic.ts';
import { MusicClientError } from '../../../src/playback/musicClient.ts';
import {
  AppleDeviceSlotsDialog,
  AppleSignInDialog,
} from '../../../src/settings/AppleMusicDialogs.tsx';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const SLOTS: AppleDeviceSlots = {
  total: 1,
  limit: 10,
  removableCount: 1,
  lockedCount: 0,
  atLimit: false,
  slots: [
    {
      guid: 'OLD',
      deviceName: '旧电脑',
      productName: 'Windows',
      registerDate: '2025-05-01',
      removable: true,
      daysRemaining: '',
      isCurrentDevice: false,
    },
  ],
};

const unmounts: Array<() => void> = [];

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 没有 matchMedia 与 Web Animations：对话框的进出场立即播完
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      finished: Promise.resolve(),
      currentTime: 0,
      playState: 'finished',
      cancel() {},
      pause() {},
      play() {},
      finish() {},
      persist() {},
      commitStyles() {},
      updatePlaybackRate() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  delete (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT;
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

function mount(
  apple:
    | Pick<AppleMusicService, 'deviceSlots' | 'removeDeviceSlot'>
    | Pick<AppleMusicService, 'loginStart' | 'login2FA' | 'loginCancel'>,
) {
  const store = createStore();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onClose = vi.fn();
  const onSignIn = vi.fn();
  act(() => {
    root.render(
      createElement(
        Provider,
        { store },
        createElement(
          ServicesContext,
          { value: serviceMap([{ key: appleMusicKey, value: apple }]) },
          'loginStart' in apple
            ? createElement(AppleSignInDialog, { onClose, onSignedIn: onSignIn })
            : createElement(AppleDeviceSlotsDialog, {
                onClose,
                onSignIn,
                onCurrentRemoved: vi.fn(),
              }),
        ),
      ),
    );
  });
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return {
    onClose,
    onSignIn,
    t: store.get(translateAtom),
    text: () => document.body.textContent ?? '',
    button: (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
        (node) => node.textContent === label,
      ),
  };
}

const fails = (code: MusicClientError['code']) => () => Promise.reject(new MusicClientError(code));

function fill(field: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`input[autocomplete="${field}"]`);
  if (!input) throw new Error(`找不到 ${field} 输入框`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Apple Music 登录', () => {
  it('密码和验证码输错时分别提示，验证码可以在原会话中重填', async () => {
    const view = mount({
      loginStart: async (_, password) =>
        password === 'bad'
          ? { status: 'invalid-credentials' as const }
          : { status: 'needs-2fa' as const, loginId: 'login-1' },
      login2FA: async (loginId) => ({ status: 'invalid-2fa' as const, loginId }),
      loginCancel: vi.fn(),
    });
    fill('username', 'user@example.test');
    fill('current-password', 'bad');
    await act(async () => view.button(view.t('online.signIn'))?.click());
    expect(view.text()).toContain(view.t('online.apple.invalidCredentials'));
    fill('current-password', 'example');
    await act(async () => view.button(view.t('online.signIn'))?.click());
    fill('one-time-code', '000000');
    await act(async () => view.button(view.t('online.apple.verify'))?.click());
    expect(view.text()).toContain(view.t('online.apple.invalidTwoFactor'));
    fill('one-time-code', '012345');
    expect(view.text()).not.toContain(view.t('online.apple.invalidTwoFactor'));
    expect(view.button(view.t('online.apple.verify'))?.disabled).toBe(false);
  });

  it.each([
    ['密码', 'license-refused', 'online.apple.deviceLimit'],
    ['验证码', 'license-refused', 'online.apple.deviceLimit'],
    ['密码', 'terms-required', 'online.apple.termsRequired'],
    ['验证码', 'terms-required', 'online.apple.termsRequired'],
  ] as const)('提交%s后收到 %s 时说明原因，允许重新登录', async (step, code, key) => {
    const view = mount({
      loginStart:
        step === '密码'
          ? fails(code)
          : async () => ({ status: 'needs-2fa' as const, loginId: 'login-1' }),
      login2FA: fails(code),
      loginCancel: vi.fn(),
    });
    fill('username', 'user@example.test');
    fill('current-password', 'example');
    await act(async () => view.button(view.t('online.signIn'))?.click());
    if (step === '验证码') {
      fill('one-time-code', '012345');
      await act(async () => view.button(view.t('online.apple.verify'))?.click());
    }
    expect(view.text()).toContain(view.t(key));
    expect(view.text()).not.toContain(view.t('online.apple.invalidCredentials'));
    expect(view.button(view.t('online.signIn'))).toBeDefined();
    expect(document.querySelector('input[autocomplete="one-time-code"]')).toBeNull();
  });
});

describe('Apple 授权设备对话框', () => {
  it('读列表要求重新登录时换成「重新登录」，对话框收起后打开登录框', async () => {
    const view = mount({ deviceSlots: fails('reauth-required'), removeDeviceSlot: vi.fn() });
    await vi.waitFor(() => expect(view.text()).toContain(view.t('online.apple.devicesReauth')));
    expect(view.button(view.t('album.retry'))).toBeUndefined();
    await act(async () => view.button(view.t('info.signInAgain'))?.click());
    await vi.waitFor(() => expect(view.onSignIn).toHaveBeenCalledOnce());
    expect(view.onClose).toHaveBeenCalledOnce();
  });

  it('其他读取失败仍给「重试」', async () => {
    const view = mount({ deviceSlots: fails('upstream-unavailable'), removeDeviceSlot: vi.fn() });
    await vi.waitFor(() => expect(view.button(view.t('album.retry'))).toBeDefined());
    expect(view.button(view.t('info.signInAgain'))).toBeUndefined();
  });

  it('移除设备要求重新登录时写明原因，并给「重新登录」', async () => {
    const view = mount({
      deviceSlots: () => Promise.resolve(SLOTS),
      removeDeviceSlot: fails('reauth-required'),
    });
    await vi.waitFor(() => expect(view.button(view.t('online.apple.deviceRemove'))).toBeDefined());
    await act(async () => view.button(view.t('online.apple.deviceRemove'))?.click());
    await act(async () => view.button(view.t('online.apple.deviceRemoveConfirm'))?.click());
    await vi.waitFor(() =>
      expect(view.text()).toContain(view.t('online.apple.deviceRemoveReauth')),
    );
    expect(view.button(view.t('info.signInAgain'))).toBeDefined();
  });
});
