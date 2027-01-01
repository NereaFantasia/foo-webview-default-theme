// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  LyricsSection,
  LyricsSectionReset,
} from '../../../../src/immersive/page/LyricsSection.tsx';
import {
  FocusHome,
  FocusLyricsReset,
  FocusLyricsSection,
} from '../../../../src/immersive/page/FocusSection.tsx';
import { presetOptionsPref } from '../../../../src/immersive/scene/scenePrefs.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneLyrics } from '../../../fixtures/sceneLyrics.ts';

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
  onTestFinished(() => void vi.unstubAllGlobals());
});

async function mountSection() {
  const env = await startSceneEnv();
  const { display, motion } = await startSceneLyrics(env, null);
  const root = env.mount(
    <>
      <LyricsSection />
      <LyricsSectionReset />
    </>,
  );
  return {
    root,
    motion,
    display,
    view: () => env.store.get(display.views.immersive),
    motionPref: () => env.store.get(motion.views.immersive.pref),
    option: (key: string) => root.querySelector<HTMLInputElement>(`[data-option="${key}"]`),
    reset: () => root.querySelector<HTMLButtonElement>('[data-group-reset]'),
  };
}

describe('LyricsSection', () => {
  it('滑块显示存档的值，自定义位置的滑块只在选了自定义时出现', async () => {
    const { display, option } = await mountSection();
    expect(option('restFade')?.value).toBe('50');
    expect(option('backdropDim')?.value).toBe('25');
    expect(option('alignPosition')).toBeNull();
    await act(async () => {
      await display.updateView('immersive', { positionMode: 'custom', backdropDim: 40 });
    });
    expect(option('backdropDim')?.value).toBe('40');
    expect(option('alignPosition')).not.toBeNull();
  });

  it('恢复默认只恢复本页的项：对齐与缩放不动；没有改过时置灰', async () => {
    const { display, view, reset } = await mountSection();
    expect(reset()?.disabled).toBe(true);
    await act(async () => {
      await display.updateView('immersive', { restFade: 30, align: 'center', fontSize: 33 });
    });
    expect(reset()?.disabled).toBe(false);
    await act(async () => reset()?.click());
    expect(view()).toMatchObject({ restFade: 50, align: 'center', fontSize: 33 });
    expect(reset()?.disabled).toBe(true);
  });

  it('WinUI 3 档本来就不模糊，恢复默认不会把它切换为自定义', async () => {
    const { display, motion, motionPref, reset } = await mountSection();
    await act(async () => {
      motion.choosePreset('winui', 'immersive');
      await display.updateView('immersive', { restFade: 30 });
    });
    await act(async () => reset()?.click());
    expect(motionPref().preset).toBe('winui');
  });
});

describe('聚焦歌词的「歌词」内页', () => {
  it('恢复默认只恢复本页的项与共用的字体，首层的淡化与压暗不动', async () => {
    const env = await startSceneEnv();
    const { display } = await startSceneLyrics(env, null);
    const root = env.mount(
      <>
        <FocusHome />
        <FocusLyricsSection />
        <FocusLyricsReset />
      </>,
    );
    const value = (key: string) =>
      root.querySelector<HTMLInputElement>(`[data-option="${key}"]`)?.value;
    expect(['unsungFade', 'dim', 'translationSize', 'speed'].map(value)).toEqual([
      '66',
      '22',
      '34',
      '100',
    ]);
    await act(async () => {
      presetOptionsPref.set(env.store, { focus: { dim: 40, speed: 60, interlude: false } }, null);
      await display.updateView('immersive', { fontSource: 'custom', fontFamily: 'Inter' });
    });
    expect(value('speed')).toBe('60');
    await act(async () => root.querySelector<HTMLButtonElement>('[data-group-reset]')?.click());
    expect(env.store.get(presetOptionsPref.atom)).toEqual({ focus: { dim: 40 } });
    expect(env.store.get(display.views.immersive).fontSource).toBe('main');
  });
});
