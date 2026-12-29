// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import type { AccountProfileState } from '../../../src/playback/accountProfiles.ts';
import { MusicClientError, musicClientKey } from '../../../src/playback/musicClient.ts';
import type { MusicAccountProfile } from '../../../src/server/musicAccount.ts';
import { AccountProfilePanel } from '../../../src/settings/AccountProfile.tsx';
import { ACCOUNT_PROFILE } from '../../fixtures/accountProfile.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

/** 签完后平台答的资料：第一项任务的按钮已做完 */
const SIGNED: MusicAccountProfile = {
  ...ACCOUNT_PROFILE,
  tasks: ACCOUNT_PROFILE.tasks.map((task, index) =>
    index === 0 && task.action ? { ...task, action: { ...task.action, done: true } } : task,
  ),
};

function mount(state: AccountProfileState, checkIn = vi.fn(async () => SIGNED)) {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  const store = createStore();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const replace = vi.fn();
  const retry = vi.fn();
  const render = (next: AccountProfileState) =>
    act(() => {
      root.render(
        createElement(
          Provider,
          { store },
          createElement(
            ServicesContext,
            { value: serviceMap([{ key: musicClientKey, value: { checkIn } }]) },
            createElement(AccountProfilePanel, {
              platform: 'wy',
              brand: { color: '#ff3a3a', logo: 'https://cdn.example.test/logo.png' },
              state: next,
              locale: 'zh-CN',
              onRetry: retry,
              onReplace: replace,
            }),
          ),
        ),
      );
    });
  render(state);
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return {
    container,
    replace,
    retry,
    render,
    t: store.get(translateAtom),
    button: (label: string) =>
      [...container.querySelectorAll('button')].find((node) => node.textContent === label),
  };
}

describe('账号卡的展开区', () => {
  it('读到资料时画出统计、标签、等级、任务与各行', () => {
    const view = mount({ status: 'ready', profile: ACCOUNT_PROFILE });
    const text = view.container.textContent ?? '';
    for (const part of ['关注', '61', '晨起DJ师', '乐力等级', '每日签到', '黑胶乐签', '每日观看'])
      expect(text).toContain(part);
    expect(text).toContain('再签 1 天可领奖');
    expect(text).toContain('26652967');
    expect(view.container.querySelector('img[alt="S7"]')).not.toBeNull();
  });

  it('点签到交给客户端，带平台、任务与资料的语言；答回的资料交给调用方，做完的任务按钮不能再点', async () => {
    const checkIn = vi.fn(async () => SIGNED);
    const view = mount({ status: 'ready', profile: ACCOUNT_PROFILE }, checkIn);
    await act(async () => view.button('签到')?.click());
    expect(checkIn).toHaveBeenCalledWith('wy', 'daily', 'zh-CN');
    expect(view.replace).toHaveBeenCalledWith(SIGNED);
    view.render({ status: 'ready', profile: SIGNED });
    expect(view.button('签到')).toBeUndefined();
    expect(view.button('已签到')?.disabled).toBe(true);
  });

  it('签到失败时写明哪项失败，按钮照旧能点', async () => {
    const checkIn = vi.fn(async (): Promise<MusicAccountProfile> => {
      throw new MusicClientError('rate-limited');
    });
    const view = mount({ status: 'ready', profile: ACCOUNT_PROFILE }, checkIn);
    await act(async () => view.button('打卡')?.click());
    expect(view.container.textContent).toContain(
      view.t('settings.account.actionFailed', { action: '打卡' }),
    );
    expect(view.replace).not.toHaveBeenCalled();
    expect(view.button('打卡')?.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('读资料失败时写原因，点重试交给调用方', () => {
    const view = mount({ status: 'failed' });
    expect(view.container.textContent).toContain(view.t('settings.account.loadFailed'));
    act(() => view.button(view.t('album.retry'))?.click());
    expect(view.retry).toHaveBeenCalledOnce();
  });
});
