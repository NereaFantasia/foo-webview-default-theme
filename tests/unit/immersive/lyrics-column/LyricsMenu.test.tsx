// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { LyricsMenu } from '../../../../src/immersive/lyrics-column/LyricsMenu.tsx';
import { lyricsSearchOpenAtom } from '../../../../src/immersive/scene/lyricsSearch.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneLyrics, type SceneLyricsAnswer } from '../../../fixtures/sceneLyrics.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

async function envFor(answer: SceneLyricsAnswer) {
  const env = await startSceneEnv();
  await startSceneLyrics(env, answer);
  env.play(makeTrack());
  await flush();
  return env;
}

/** 打开着面板挂上去。面板画在 body 下 */
async function openMenu(answer: SceneLyricsAnswer, sizing?: ReactNode) {
  installDom();
  const env = await envFor(answer);
  env.mount(
    <LyricsMenu active open sizing={sizing} onOpenChange={() => {}}>
      <button type="button">键</button>
    </LyricsMenu>,
  );
  await flush();
  return env;
}

function tool(name: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-lyrics-tool="${name}"]`);
  if (!found) throw new Error(`没有 ${name}`);
  return found;
}
const off = (name: string) => tool(name).closest('[data-off]') !== null;

describe('LyricsMenu', () => {
  it('没有歌词时各项照样在，用不上的不可用，搜索与设置可用', async () => {
    await openMenu(null);
    for (const name of ['translation', 'romanization', 'timing']) expect(off(name)).toBe(true);
    for (const name of ['search', 'settings']) expect(off(name)).toBe(false);
  });

  it('带译文没有音译：译文可用并且开着，音译不可用也不显示为打开', async () => {
    await openMenu({
      text: '[00:01]Hello\n[00:01]你好\n[00:05]World\n[00:05]世界',
      synced: true,
    });
    expect(off('translation')).toBe(false);
    expect(tool('translation')).toHaveProperty('checked', true);
    expect(off('romanization')).toBe(true);
    expect(tool('romanization')).toHaveProperty('checked', false);
  });

  it('给了自己的字号就代替滚动歌词的缩放与对齐，其余各项不变', async () => {
    await openMenu({ text: '[00:01]Hello\n[00:05]World', synced: true }, <p>own size</p>);
    const menu = document.querySelector('[data-lyrics-menu]');
    expect(menu?.textContent).toContain('own size');
    expect(menu?.textContent).not.toMatch(/Lyrics scale|Text alignment/);
    for (const name of ['search', 'reload', 'timing', 'settings']) expect(off(name)).toBe(false);
  });

  it('展开搜索期间版式知道搜索开着，返回后不再算', async () => {
    const env = await openMenu(null);
    act(() => tool('search').click());
    expect(env.store.get(lyricsSearchOpenAtom)).toBe(true);
    const back = document.querySelector<HTMLElement>('[aria-label="Close search"]');
    await act(async () => {
      back?.click();
      await flush();
    });
    // 收回的动画播完才卸掉搜索
    await vi.waitFor(() => expect(env.store.get(lyricsSearchOpenAtom)).toBe(false));
  });
});

/** jsdom 没有 ResizeObserver、matchMedia 与 Web Animations，浮层的定位与动效要用。动画给一个立刻播完的 */
function installDom() {
  vi.stubGlobal('CSS', { supports: () => true });
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      finished: Promise.resolve(),
      playState: 'finished',
      cancel() {},
      finish() {},
      pause() {},
      play() {},
      persist() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'animate');
  });
}
