import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import {
  chooseSubtitleStyle,
  loadSubtitleStyle,
  resetSubtitleStyle,
  subtitleStyleAtom,
} from '../../../../src/video/subtitles/subtitleStyle.ts';

const KEY = 'default-theme.video-subtitle-style.v1';

const DEFAULTS = {
  size: 100,
  effect: 'outline',
  background: 'none',
  position: 'bottom',
  font: '',
  weight: null,
  color: '',
};

function setup(saved: unknown) {
  const items = new Map([[KEY, JSON.stringify(saved)]]);
  const storage: PrefStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
  const store = createStore();
  loadSubtitleStyle(store, storage);
  return { store, storage, saved: () => JSON.parse(items.get(KEY) ?? 'null') as unknown };
}

describe('字幕样式偏好', () => {
  it('只存了原来四项的旧存档照用，字体、字重与颜色取缺省', () => {
    const { store } = setup({ size: 150, effect: 'shadow', background: 'opaque', position: 'top' });
    expect(store.get(subtitleStyleAtom)).toEqual({
      ...DEFAULTS,
      size: 150,
      effect: 'shadow',
      background: 'opaque',
      position: 'top',
    });
  });

  it('字体、字重与颜色照存档读出，颜色统一成小写', () => {
    const { store } = setup({ ...DEFAULTS, font: ' Noto Sans SC ', weight: 640, color: '#FFEE00' });
    expect(store.get(subtitleStyleAtom)).toMatchObject({
      font: 'Noto Sans SC',
      weight: 640,
      color: '#ffee00',
    });
  });

  it('哪一项认不出就只那一项回到缺省，其余照旧', () => {
    const { store } = setup({
      size: 150,
      effect: 'glow',
      background: 'opaque',
      position: 'middle',
      font: 'Bad\u0007Font',
      weight: 1200,
      color: 'yellow',
    });
    expect(store.get(subtitleStyleAtom)).toEqual({ ...DEFAULTS, size: 150, background: 'opaque' });
  });

  it('改一项只改那一项并写回；恢复默认后各项回到缺省', () => {
    const { store, storage, saved } = setup({ ...DEFAULTS, size: 75 });
    chooseSubtitleStyle(store, { color: '#00fcfb' }, storage);
    expect(saved()).toEqual({ ...DEFAULTS, size: 75, color: '#00fcfb' });
    resetSubtitleStyle(store, storage);
    expect(store.get(subtitleStyleAtom)).toEqual(DEFAULTS);
    expect(saved()).toEqual(DEFAULTS);
  });
});
