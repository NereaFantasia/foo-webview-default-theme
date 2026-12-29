import { createStore } from 'jotai/vanilla';
import { expect, test } from 'vitest';
import {
  chooseMainFrame,
  loadMainFrame,
  MAIN_FRAME_DEFAULTS,
  MAIN_FRAME_KEY,
  mainFrameAtom,
} from '../../../src/theme/mainFrame.ts';

function memory(seed?: string) {
  const values = new Map(seed === undefined ? [] : [[MAIN_FRAME_KEY, seed]]);
  return {
    values,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    },
  };
}

test('选过的外框下次启动原样恢复', () => {
  const { storage } = memory();
  const store = createStore();
  loadMainFrame(store, storage);
  chooseMainFrame(store, 'radius', 'small', storage);
  chooseMainFrame(store, 'stroke', false, storage);
  const restored = createStore();
  loadMainFrame(restored, storage);
  expect(restored.get(mainFrameAtom)).toEqual({
    ...MAIN_FRAME_DEFAULTS,
    radius: 'small',
    stroke: false,
  });
});

test('存档里认不出的项取缺省，其余照用', () => {
  const store = createStore();
  loadMainFrame(
    store,
    memory(JSON.stringify({ radius: '12px', stroke: 'no', shadow: 'deep', gutter: 'roomy' }))
      .storage,
  );
  expect(store.get(mainFrameAtom)).toEqual({
    ...MAIN_FRAME_DEFAULTS,
    shadow: 'deep',
    gutter: 'roomy',
  });
  loadMainFrame(store, memory('{broken').storage);
  expect(store.get(mainFrameAtom)).toEqual(MAIN_FRAME_DEFAULTS);
});
