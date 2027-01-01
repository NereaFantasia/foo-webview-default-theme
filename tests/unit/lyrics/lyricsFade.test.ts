// @vitest-environment jsdom
import { DomLyricPlayer, LayoutReason, type LyricLine } from '@applemusic-like-lyrics/core';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { levelLyricRows, lyricsFadeStyle } from '../../../src/lyrics/lyricsFade.ts';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly report: (entries: readonly object[]) => void;
      constructor(report: (entries: readonly object[]) => void) {
        this.report = report;
      }
      // 播放器按量到的高度判断行在不在可视区，jsdom 不排版，一律给 600 × 400
      observe(target: Element) {
        const contentRect = { width: 600, height: 400 };
        queueMicrotask(() => this.report([{ target, contentRect }]));
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('CSS', { supports: () => true });
  onTestFinished(() => void vi.unstubAllGlobals());
});

const line = (word: string, startTime: number): LyricLine => ({
  words: [{ word, startTime, endTime: startTime + 1000 }],
  startTime,
  endTime: startTime + 1000,
  translatedLyric: '译文',
  romanLyric: '',
  isBG: false,
  isDuet: false,
});

/** 逐行歌词播放到第一句时，各行外层的行内透明度 */
async function rowOpacities(level: boolean): Promise<string[]> {
  const player = new DomLyricPlayer();
  onTestFinished(() => player.dispose());
  if (level) levelLyricRows(player);
  // 关闭弹簧后各行当场到位，不必推进许多帧
  player.setEnableSpring(false);
  document.body.append(player.getElement());
  await Promise.resolve();
  player.setLyricLines([line('一', 0), line('二', 2000), line('三', 4000)], 0);
  player.setCurrentTime(500, true);
  player.calcLayout(LayoutReason.ConfigChange);
  for (let frame = 0; frame < 3; frame += 1) player.update(16);
  return [...player.getElement().querySelectorAll<HTMLElement>('[class*="lyricLineWrapper"]')].map(
    (row) => row.style.opacity,
  );
}

describe('levelLyricRows', () => {
  it('AMLL 写在逐行歌词外层的淡显被去掉，淡显只由样式表给出', async () => {
    expect(await rowOpacities(false)).toContain('0.2');
    const levelled = await rowOpacities(true);
    expect(levelled.length).toBeGreaterThan(0);
    expect(levelled.filter((opacity) => opacity !== '' && opacity !== '1')).toEqual([]);
  });
});

describe('lyricsFadeStyle', () => {
  it('当前行未唱的字比非当前行略浓，非当前行淡化调到最低时仍与已唱的字分得开', () => {
    const unsung = (rest: number) => lyricsFadeStyle({ rest, translation: 25 })['--lyrics-unsung'];
    expect(unsung(50)).toBe('0.55');
    expect(unsung(20)).toBe('0.65');
  });
});
