// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { miniWindowAtom } from '../../../../src/host/miniWindow.ts';
import { LyricsColumn } from '../../../../src/immersive/lyrics-column/LyricsColumn.tsx';
import { LyricsEmpty } from '../../../../src/immersive/lyrics-column/LyricsEmpty.tsx';
import { lyricsShownAtom } from '../../../../src/immersive/scene/lyricsShown.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneLyrics, type SceneLyricsAnswer } from '../../../fixtures/sceneLyrics.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

async function columnFor(answer: SceneLyricsAnswer, showStatus = false) {
  const env = await startSceneEnv();
  await startSceneLyrics(env, answer);
  env.play(makeTrack());
  await flush();
  return env.render(<LyricsColumn size="large" showStatus={showStatus} />);
}

describe('LyricsColumn', () => {
  it('带时间轴的歌词：播放器在固定深色里，行宽上限写在栏上，动画层对读屏隐藏、另放纯文字', async () => {
    const html = await columnFor({ text: '[00:01]第一句\n[00:05]第二句', synced: true });
    expect(html).toContain('data-scene-element="lyrics"');
    expect(html).toContain('data-lyrics-status="ready"');
    expect(html).toContain('--amll-lp-width:min(100%, 760px)');
    expect(html).toContain('data-scheme="dark"');
    expect(html).toMatch(/aria-hidden="true"/);
    expect(html).toContain('第一句');
    expect(html).toContain('第二句');
  });

  it('没有时间轴的歌词按纯文本排，不画播放器', async () => {
    const html = await columnFor({ text: '第一行\n第二行', synced: false });
    expect(html).toContain('data-lyrics-status="ready"');
    expect(html).toContain('第一行');
    expect(html).toContain('第二行');
    expect(html).not.toContain('data-scheme');
  });

  it('没有歌词、侧栏不是用户展开的：栏是空的，不画提示与重试', async () => {
    const html = await columnFor(null);
    expect(html).toContain('data-scene-element="lyrics"');
    expect(html).not.toContain('data-lyrics-status="ready"');
    expect(html).not.toContain('Retry');
    expect(html).not.toContain('Search online lyrics');
    expect(html).not.toContain('role="status"');
  });

  it('没有歌词、用户展开了侧栏：画说明；联网关着时给「搜索在线歌词」并写明会发送什么', async () => {
    const html = await columnFor(null, true);
    expect(html).toContain('role="status"');
    expect(html).toContain('No local lyrics found');
    expect(html).toContain('Search online lyrics');
    expect(html).toMatch(/aria-describedby="([^"]+)"/);
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`id="${id}"`);
  });

  it('纯音乐用图标加文字标明，不给搜索在线歌词的入口；没找到歌词时仍是一行文字', async () => {
    const env = await startSceneEnv();
    await startSceneLyrics(env, null);
    const html = (reason: 'instrumental' | 'online') =>
      env.render(<LyricsEmpty state={{ status: 'missing', key: 'k', reason }} />);
    expect(html('instrumental')).toMatch(/data-instrumental-note[^>]*><svg[\s\S]*Instrumental/);
    expect(html('instrumental')).not.toContain('Search online lyrics');
    expect(html('online')).not.toContain('data-instrumental-note');
  });

  it('有歌词时展开侧栏也不画说明', async () => {
    const html = await columnFor({ text: '[00:01]第一句', synced: true }, true);
    expect(html).toContain('data-lyrics-status="ready"');
    expect(html).not.toContain('role="status"');
  });

  function installColumnDom() {
    vi.stubGlobal('CSS', { supports: () => true });
    // jsdom 没有 ResizeObserver 与 matchMedia：歌词栏要量宽度，给 400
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
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly report: (entries: readonly { contentRect: { width: number } }[]) => void;
        constructor(report: (entries: readonly { contentRect: { width: number } }[]) => void) {
          this.report = report;
        }
        observe() {
          this.report([{ contentRect: { width: 400 } }]);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    // 浮层的进场动效走 Web Animations，jsdom 也没有：给一个立刻播完的
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: () => ({
        finished: Promise.resolve(),
        onfinish: null,
        playState: 'finished',
        cancel() {},
        finish() {},
        pause() {},
        play() {},
        persist() {},
        commitStyles() {},
        addEventListener() {},
        removeEventListener() {},
      }),
    });
    onTestFinished(() => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(Element.prototype, 'animate');
    });
  }

  async function mountedLyrics() {
    installColumnDom();
    const env = await startSceneEnv();
    await startSceneLyrics(env, { text: '[00:01]第一首\n[00:04]第二句', synced: true });
    env.play(makeTrack());
    await flush();
    const root = env.mount(<LyricsColumn size="large" />);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    function mini(active: boolean) {
      act(() => {
        env.store.set(miniWindowAtom, {
          ...env.store.get(miniWindowAtom),
          active,
          phase: active ? 'mini' : 'full',
        });
      });
    }
    const column = root.querySelector('[data-scene-element="lyrics"]');
    if (!column) throw new Error('歌词栏未挂载');
    return { env, column, mini };
  }

  it('背景只在歌词栏有歌词时压暗：换到没有歌词的曲目后不再压暗', async () => {
    const { env } = await mountedLyrics();
    expect(env.store.get(lyricsShownAtom)).toBe(true);
    env.host.answer('lyrics.get', { success: true, available: false, path: '' });
    await act(async () => {
      env.play(makeTrack({ path: 'file://E:/Music/none.flac', title: '没有歌词' }));
      await flush();
    });
    expect(env.store.get(lyricsShownAtom)).toBe(false);
  });

  it('短暂切到迷你播放器时复用歌词，停留较久才释放，恢复后重新显示', async () => {
    const { column, mini } = await mountedLyrics();
    const player = () => column.querySelector('.amll-lyric-player');
    const first = player();
    expect(first).not.toBeNull();
    mini(true);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    mini(false);
    expect(player()).toBe(first);
    mini(true);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(player()).toBe(first);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(player()).toBeNull();
    mini(false);
    expect(player()).not.toBeNull();
    expect(column.textContent).toContain('第一首');
  });

  it('切到迷你播放器后立即换曲，完整窗口等到还原才排新歌词', async () => {
    const { env, column, mini } = await mountedLyrics();
    mini(true);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      source: 'embedded',
      path: '',
      lyrics: '[00:01]新曲目\n[00:04]第二句',
      synced: true,
    });
    await act(async () => {
      env.play(makeTrack({ path: 'file://E:/Music/Next.flac', title: '第二首' }));
      await flush();
    });
    expect(column.querySelector('.amll-lyric-player')).toBeNull();
    expect(column.textContent).not.toContain('新曲目');
    mini(false);
    expect(column.textContent).toContain('新曲目');
    expect(column.textContent).not.toContain('第一首');
  });
});
