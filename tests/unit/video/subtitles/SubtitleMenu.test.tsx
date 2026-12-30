// @vitest-environment jsdom
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { SubtitleButton } from '../../../../src/video/subtitles/SubtitleMenu.tsx';
import { subtitleStyleAtom } from '../../../../src/video/subtitles/subtitleStyle.ts';
import type { SubtitleState, SubtitlesService } from '../../../../src/video/subtitles/subtitles.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const STATE: SubtitleState = {
  video: 'bl:BV19dCVzWEVe_1',
  sources: [],
  unavailable: [],
  selected: null,
  cues: [],
  offset: 0,
  denied: false,
  loginRequired: true,
  notice: null,
};

function service(openSettings: (() => void) | null): SubtitlesService {
  return {
    state: atom(STATE),
    select: async () => {},
    toggle: async () => null,
    load: async () => {},
    nudge() {},
    resetOffset() {},
    openSettings,
    dispose() {},
  };
}

describe('字幕菜单', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: false,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }));
    // jsdom 没有 Web Animations：菜单的进出场立即播完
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
    Object.assign(Element.prototype, { getAnimations: () => [], checkVisibility: () => true });
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    for (const name of ['animate', 'getAnimations', 'checkVisibility'])
      Reflect.deleteProperty(Element.prototype, name);
  });

  function open(subtitles: SubtitlesService) {
    const store = createStore();
    act(() =>
      root.render(
        createElement(
          Provider,
          { store },
          createElement(
            FluentProvider,
            { theme: webLightTheme },
            createElement(SubtitleButton, { subtitles }),
          ),
        ),
      ),
    );
    act(() => host.querySelector('button')?.click());
    const t = store.get(translateAtom);
    const item = (text: string) =>
      [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
        (node) => node.textContent?.includes(text) ?? false,
      );
    const click = (text: string) => act(() => item(text)?.click());
    return { store, t, item, click };
  }

  it('字幕要登录时列一项灰掉的「AI 字幕（需登录）」', () => {
    const { t, item } = open(service(null));
    expect(item(t('subtitles.loginRequired'))?.getAttribute('aria-disabled')).toBe('true');
  });

  it('「字幕样式」里选一档立即写进与设置页同一份偏好，菜单不收起；「更多字幕设置…」去设置', () => {
    const openSettings = vi.fn();
    const { store, t, item, click } = open(service(openSettings));
    click(t('subtitles.style'));
    click('150%');
    expect(store.get(subtitleStyleAtom).size).toBe(150);
    expect(item('150%')?.getAttribute('aria-checked')).toBe('true');
    click(t('subtitles.moreSettings'));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('装配时没给去设置的入口，子菜单里不出「更多字幕设置…」', () => {
    const { t, item, click } = open(service(null));
    click(t('subtitles.style'));
    expect(item('150%')).toBeDefined();
    expect(item(t('subtitles.moreSettings'))).toBeUndefined();
  });
});
