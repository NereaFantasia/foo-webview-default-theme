import { createStore } from 'jotai/vanilla';
import { expect, test } from 'vitest';
import { createDataWriter } from '../../../../src/kit/dataWrite.ts';
import { chooseColorMode } from '../../../../src/theme/colorScheme.ts';
import {
  BACKGROUND_DEFAULTS,
  backgroundParametersAtom,
  backgroundPreferencesAtom,
  backgroundShadeAtom,
  backgroundSourceAtom,
  chooseBackgroundParameter,
  chooseBackgroundSource,
  loadWindowBackground,
  migrateWindowBackground,
  shellTextGuardAtom,
  WINDOW_BACKGROUND_KEY,
  WINDOW_BACKGROUND_V1_KEY,
} from '../../../../src/theme/background/windowBackground.ts';

/** 同一份内存既给写入助手（迁移）也给页面偏好（读取），值与代数都在里面 */
function memory(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const writer = createDataWriter({
    storage: {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: async (key: string) => {
        values.delete(key);
      },
    },
    locks: navigator.locks,
    now: () => 100,
  });
  const prefs = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  return { values, writer, prefs };
}

test('深浅参数独立保存，首帧恢复自绘来源且不改旧材质键', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const store = createStore();
  loadWindowBackground(store, storage);
  chooseBackgroundSource(store, 'cover', storage);
  chooseBackgroundParameter(store, 'dark', 'shade', 35, storage);
  expect(store.get(backgroundPreferencesAtom).light).toEqual(BACKGROUND_DEFAULTS.light);
  const restored = createStore();
  loadWindowBackground(restored, storage);
  chooseColorMode(restored, 'dark', null);
  expect(restored.get(backgroundSourceAtom)).toBe('cover');
  expect(restored.get(backgroundParametersAtom).shade).toBe(35);
  expect([...values.keys()]).toEqual([WINDOW_BACKGROUND_KEY]);
});

test('参数钳位与坏存档回退，不接受非有限数或 CSS 注入', () => {
  const store = createStore();
  loadWindowBackground(store, {
    getItem: () =>
      JSON.stringify({ source: 'url(x)', dark: { blur: 999, shade: 'bad', inactive: -1 } }),
    setItem() {},
  });
  expect(store.get(backgroundSourceAtom)).toBe('material');
  expect(store.get(backgroundPreferencesAtom).dark).toEqual({
    ...BACKGROUND_DEFAULTS.dark,
    blur: 120,
    inactive: 0,
  });
  chooseBackgroundParameter(store, 'dark', 'shade', NaN, null);
  expect(store.get(backgroundPreferencesAtom).dark.shade).toBe(BACKGROUND_DEFAULTS.dark.shade);
  loadWindowBackground(store, { getItem: () => '{broken', setItem() {} });
  expect(store.get(backgroundPreferencesAtom)).toEqual(BACKGROUND_DEFAULTS);
});

test('存储抛错仍可本次选择背景', () => {
  const storage = {
    getItem(): string | null {
      throw new Error();
    },
    setItem() {
      throw new Error();
    },
  };
  const store = createStore();
  loadWindowBackground(store, storage);
  chooseBackgroundSource(store, 'palette', storage);
  expect(store.get(backgroundSourceAtom)).toBe('palette');
});

test('升级时旧遮罩换算成并入后的值：缺省观感不变，调过的按同一比例换算', async () => {
  const { values, writer, prefs } = memory({
    [WINDOW_BACKGROUND_V1_KEY]: JSON.stringify({
      source: 'cover',
      light: { blur: 30 },
      dark: { shade: 0, content: 70 },
    }),
  });
  await migrateWindowBackground(writer);
  const store = createStore();
  loadWindowBackground(store, prefs);
  const migrated = store.get(backgroundPreferencesAtom);
  expect(migrated.source).toBe('cover');
  expect(migrated.light).toEqual({ ...BACKGROUND_DEFAULTS.light, blur: 30 });
  expect(migrated.dark).toEqual({ ...BACKGROUND_DEFAULTS.dark, shade: 84, content: 70 });
  // 旧键留给回滚的旧版本读
  expect(values.has(WINDOW_BACKGROUND_V1_KEY)).toBe(true);
});

test('新格式写过之后不再从旧格式迁移', async () => {
  const { writer, prefs } = memory({
    [WINDOW_BACKGROUND_V1_KEY]: JSON.stringify({ source: 'image' }),
  });
  await migrateWindowBackground(writer);
  await writer.run(async (scope) => {
    await scope.setLocal(WINDOW_BACKGROUND_KEY, JSON.stringify({ source: 'palette' }));
  });
  await migrateWindowBackground(writer);
  const store = createStore();
  loadWindowBackground(store, prefs);
  expect(store.get(backgroundSourceAtom)).toBe('palette');
});

test('回滚后旧版本改过旧格式，再升级时保留新格式里旧格式表达不了的遮罩', async () => {
  const { writer, prefs } = memory();
  await writer.run(async (scope) => {
    await scope.setLocal(
      WINDOW_BACKGROUND_KEY,
      JSON.stringify({ source: 'palette', dark: { paletteShade: 40, materialShade: 30 } }),
    );
  });
  await writer.run(async (scope) => {
    await scope.setLocal(WINDOW_BACKGROUND_V1_KEY, JSON.stringify({ source: 'cover' }));
  });
  await migrateWindowBackground(writer);
  const store = createStore();
  loadWindowBackground(store, prefs);
  const dark = store.get(backgroundPreferencesAtom).dark;
  expect(store.get(backgroundSourceAtom)).toBe('cover');
  expect([dark.shade, dark.paletteShade, dark.materialShade]).toEqual([88, 40, 30]);
});

test('遮罩按来源分开：每种来源调的是自己那一项', () => {
  const store = createStore();
  loadWindowBackground(store, null);
  chooseColorMode(store, 'dark', null);
  chooseBackgroundSource(store, 'palette', null);
  chooseBackgroundParameter(store, 'dark', 'paletteShade', 30, null);
  expect(store.get(backgroundShadeAtom)).toBe(30);
  chooseBackgroundSource(store, 'cover', null);
  expect(store.get(backgroundShadeAtom)).toBe(BACKGROUND_DEFAULTS.dark.shade);
  chooseBackgroundSource(store, 'material', null);
  expect(store.get(backgroundShadeAtom)).toBe(0);
});

test('外壳文字只在封面、图片做背景且遮罩低于一半时保底', () => {
  const store = createStore();
  loadWindowBackground(store, null);
  chooseColorMode(store, 'dark', null);
  chooseBackgroundSource(store, 'image', null);
  expect(store.get(shellTextGuardAtom)).toBe(false);
  chooseBackgroundParameter(store, 'dark', 'shade', 49, null);
  expect(store.get(shellTextGuardAtom)).toBe(true);
  chooseBackgroundSource(store, 'palette', null);
  expect(store.get(shellTextGuardAtom)).toBe(false);
});
