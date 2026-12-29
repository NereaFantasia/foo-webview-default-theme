import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import {
  capsuleBlurAtom,
  capsuleHeightOf,
  CAPSULE_BLUR_STORAGE_KEY,
  choosePlayerBarSize,
  choosePlayerBarStyle,
  choosePlayerExpand,
  chooseCapsuleBlur,
  chooseProgressStyle,
  DEFAULT_PLAYER_SIZES,
  loadPlayerBarStyle,
  PLAYER_BAR_STORAGE_KEY,
  PLAYER_EXPAND_KEY,
  PLAYER_SIZE_STORAGE_KEYS,
  playerBarSizeAtoms,
  playerBarStyleAtom,
  playerShellOf,
  titlebarHeightOf,
  type PlayerBarStyle,
  PROGRESS_STORAGE_KEY,
  playerExpandAtom,
  progressStyleAtom,
  resolvePlayerLayout,
  type PlayerLayoutEnv,
} from '../../../src/theme/playerBarStyle.ts';
import type { PrefStorage } from '../../../src/kit/localPref.ts';

function storageWith(value: string | null) {
  const saved = new Map<string, string>();
  if (value !== null) saved.set(PLAYER_BAR_STORAGE_KEY, value);
  return {
    saved,
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, next: string) => void saved.set(key, next),
  };
}

const throwing = {
  getItem(): string | null {
    throw new Error('SecurityError');
  },
  setItem(): void {
    throw new Error('QuotaExceededError');
  },
};

/** 从一个新 store 读回存档里的形态。 */
function readPlayerBarStyle(storage: PrefStorage | null) {
  const store = createStore();
  loadPlayerBarStyle(store, storage);
  return store.get(playerBarStyleAtom);
}

describe('读存档', () => {
  it('没有存档时是底部通栏', () => {
    expect(readPlayerBarStyle(storageWith(null))).toBe('bottom');
  });

  it('认得的三种原样读回', () => {
    expect(readPlayerBarStyle(storageWith('titlebar'))).toBe('titlebar');
    expect(readPlayerBarStyle(storageWith('bottom'))).toBe('bottom');
    expect(readPlayerBarStyle(storageWith('capsule'))).toBe('capsule');
    expect(readPlayerBarStyle(storageWith('overhead'))).toBe('overhead');
  });

  it('取值不认得时回到缺省', () => {
    expect(readPlayerBarStyle(storageWith('"titlebar"'))).toBe('bottom');
    expect(readPlayerBarStyle(storageWith('floating'))).toBe('bottom');
    expect(readPlayerBarStyle(storageWith(''))).toBe('bottom');
  });

  it('存储被禁、读的时候抛错都回到缺省', () => {
    expect(readPlayerBarStyle(null)).toBe('bottom');
    expect(readPlayerBarStyle(throwing)).toBe('bottom');
  });
});

describe('loadPlayerBarStyle', () => {
  it('读到的形态写进 store', () => {
    const store = createStore();
    expect(store.get(playerBarStyleAtom)).toBe('bottom');
    loadPlayerBarStyle(store, storageWith('titlebar'));
    expect(store.get(playerBarStyleAtom)).toBe('titlebar');
  });
});

describe('胶囊模糊偏好', () => {
  it('默认开启，关闭独立保存并在重新载入时恢复，不改变播放栏位置', () => {
    const storage = storageWith('capsule');
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    expect(store.get(capsuleBlurAtom)).toBe(true);
    chooseCapsuleBlur(store, false, storage);
    expect(store.get(capsuleBlurAtom)).toBe(false);
    expect(storage.saved.get(CAPSULE_BLUR_STORAGE_KEY)).toBe('off');
    expect(storage.saved.get(PLAYER_BAR_STORAGE_KEY)).toBe('capsule');
    const restored = createStore();
    loadPlayerBarStyle(restored, storage);
    expect(restored.get(capsuleBlurAtom)).toBe(false);
    expect(restored.get(playerBarStyleAtom)).toBe('capsule');
    chooseCapsuleBlur(restored, true, storage);
    expect(storage.saved.get(CAPSULE_BLUR_STORAGE_KEY)).toBe('on');
  });

  it('无效值按开启处理，存储不可用时仍可关闭', () => {
    const storage = storageWith('bottom');
    storage.saved.set(CAPSULE_BLUR_STORAGE_KEY, 'false');
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    expect(store.get(capsuleBlurAtom)).toBe(true);
    chooseCapsuleBlur(store, false, throwing);
    expect(store.get(capsuleBlurAtom)).toBe(false);
  });
});

describe('playerShellOf', () => {
  it('底部通栏：各档都是通栏；宽窗里主视图通顶、导航键在导航行，窄窗里导航键在标题栏', () => {
    for (const wide of [true, false]) {
      expect(playerShellOf('bottom', wide)).toEqual({
        inTitlebar: false,
        capsule: false,
        bottom: true,
        panels: false,
        fullHeight: wide,
        overhead: false,
        navRow: wide,
        capsuleSizeFrom: 'capsule',
      });
    }
  });

  it('标题栏：宽窗放进标题栏，窄窗换成胶囊，胶囊按标题栏存的档位排；导航行都在', () => {
    expect(playerShellOf('titlebar', true)).toEqual({
      inTitlebar: true,
      capsule: false,
      bottom: false,
      panels: false,
      fullHeight: false,
      overhead: false,
      navRow: true,
      capsuleSizeFrom: 'titlebar',
    });
    expect(playerShellOf('titlebar', false)).toEqual({
      inTitlebar: false,
      capsule: true,
      bottom: false,
      panels: false,
      fullHeight: false,
      overhead: false,
      navRow: true,
      capsuleSizeFrom: 'titlebar',
    });
  });

  it('悬浮栏：各档都是胶囊、导航键都在导航行，两侧并入主视图；宽窗里主视图通顶', () => {
    for (const wide of [true, false]) {
      expect(playerShellOf('capsule', wide)).toEqual({
        inTitlebar: false,
        capsule: true,
        bottom: false,
        panels: true,
        fullHeight: wide,
        overhead: false,
        navRow: true,
        capsuleSizeFrom: 'capsule',
      });
    }
  });
});

describe('窄窗里顶部排得下一行', () => {
  it('播放栏在内容卡里时主视图照样通顶，标题栏不另占一行；其余位置不变', () => {
    for (const style of ['capsule', 'overhead'] as const) {
      const shell = playerShellOf(style, false, true);
      expect(shell).toMatchObject({ fullHeight: true, capsule: true, overhead: false });
      expect(titlebarHeightOf(shell)).toBe(68);
    }
    for (const style of ['bottom', 'titlebar'] as const)
      expect(playerShellOf(style, false, true)).toEqual(playerShellOf(style, false, false));
  });
});

describe('titlebarHeightOf', () => {
  it('主视图通顶时按播放栏在不在内容卡里分两档，排不下一行的窄窗都是 48', () => {
    const height = (style: PlayerBarStyle, wide: boolean) =>
      titlebarHeightOf(playerShellOf(style, wide));
    expect(height('bottom', true)).toBe(60);
    expect(height('capsule', true)).toBe(68);
    expect(height('overhead', true)).toBe(68);
    for (const style of ['bottom', 'titlebar', 'capsule', 'overhead'] as const)
      expect(height(style, false)).toBe(48);
  });
});

describe('choosePlayerBarStyle', () => {
  it('换形态立即生效并落盘，下次启动读回的是它', () => {
    const store = createStore();
    const storage = storageWith(null);
    loadPlayerBarStyle(store, storage);
    choosePlayerBarStyle(store, 'titlebar', storage);
    expect(store.get(playerBarStyleAtom)).toBe('titlebar');
    expect(storage.saved.get(PLAYER_BAR_STORAGE_KEY)).toBe('titlebar');

    const next = createStore();
    loadPlayerBarStyle(next, storage);
    expect(next.get(playerBarStyleAtom)).toBe('titlebar');
  });

  it('和此刻一样就不写存档', () => {
    const store = createStore();
    const storage = storageWith(null);
    choosePlayerBarStyle(store, 'bottom', storage);
    expect(storage.saved.has(PLAYER_BAR_STORAGE_KEY)).toBe(false);
  });

  it('存储被禁或写满时这一次照常生效', () => {
    const store = createStore();
    choosePlayerBarStyle(store, 'titlebar', throwing);
    expect(store.get(playerBarStyleAtom)).toBe('titlebar');
    choosePlayerBarStyle(store, 'bottom', null);
    expect(store.get(playerBarStyleAtom)).toBe('bottom');
  });
});

const WIDE: PlayerLayoutEnv = { tier: 'wide', roomy: true, cardRoomy: true };

describe('档位存档', () => {
  it('没有存档时各形态用缺省：底栏大、标题栏中、胶囊中', () => {
    const store = createStore();
    loadPlayerBarStyle(store, storageWith(null));
    expect(store.get(playerBarSizeAtoms.bottom)).toBe('large');
    expect(store.get(playerBarSizeAtoms.titlebar)).toBe('medium');
    expect(store.get(playerBarSizeAtoms.capsule)).toBe('medium');
  });

  it('各形态各存各的，读回的是上次选的', () => {
    const storage = storageWith(null);
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    choosePlayerBarSize(store, 'capsule', 'small', storage);
    choosePlayerBarSize(store, 'bottom', 'medium', storage);
    expect(storage.saved.get(PLAYER_SIZE_STORAGE_KEYS.capsule)).toBe('small');
    expect(storage.saved.get(PLAYER_SIZE_STORAGE_KEYS.bottom)).toBe('medium');
    expect(storage.saved.has(PLAYER_SIZE_STORAGE_KEYS.titlebar)).toBe(false);

    const next = createStore();
    loadPlayerBarStyle(next, storage);
    expect(next.get(playerBarSizeAtoms.capsule)).toBe('small');
    expect(next.get(playerBarSizeAtoms.bottom)).toBe('medium');
    expect(next.get(playerBarSizeAtoms.titlebar)).toBe(DEFAULT_PLAYER_SIZES.titlebar);
  });

  it('取值不认得时回到该形态的缺省', () => {
    for (const bad of ['huge', 'lcd.small', '', '"small"']) {
      const storage = storageWith(null);
      storage.saved.set(PLAYER_SIZE_STORAGE_KEYS.capsule, bad);
      const store = createStore();
      loadPlayerBarStyle(store, storage);
      expect(store.get(playerBarSizeAtoms.capsule), bad).toBe(DEFAULT_PLAYER_SIZES.capsule);
    }
  });

  it('和此刻一样就不写存档，存储被禁时这一次照常生效', () => {
    const storage = storageWith(null);
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    choosePlayerBarSize(store, 'capsule', DEFAULT_PLAYER_SIZES.capsule, storage);
    expect(storage.saved.has(PLAYER_SIZE_STORAGE_KEYS.capsule)).toBe(false);
    choosePlayerBarSize(store, 'capsule', 'large', throwing);
    expect(store.get(playerBarSizeAtoms.capsule)).toBe('large');
  });
});

describe('进度条样式偏好', () => {
  it('缺省是细线带手柄，粗条独立保存并读回，不动形态与版式', () => {
    const storage = storageWith('bottom');
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    expect(store.get(progressStyleAtom)).toBe('line');
    chooseProgressStyle(store, 'bar', storage);
    expect(storage.saved.get(PROGRESS_STORAGE_KEY)).toBe('bar');
    expect(storage.saved.get(PLAYER_BAR_STORAGE_KEY)).toBe('bottom');
    const next = createStore();
    loadPlayerBarStyle(next, storage);
    expect(next.get(progressStyleAtom)).toBe('bar');
  });

  it('取值不认得时按缺省', () => {
    const storage = storageWith(null);
    storage.saved.set(PROGRESS_STORAGE_KEY, 'thick');
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    expect(store.get(progressStyleAtom)).toBe('line');
  });
});

describe('顶部播放栏的展开方式', () => {
  it('缺省悬停，选成点击后下次启动仍是点击，取值不认得时按缺省', () => {
    const storage = storageWith(null);
    const store = createStore();
    loadPlayerBarStyle(store, storage);
    expect(store.get(playerExpandAtom)).toBe('hover');
    choosePlayerExpand(store, 'click', storage);
    const next = createStore();
    loadPlayerBarStyle(next, storage);
    expect(next.get(playerExpandAtom)).toBe('click');
    storage.saved.set(PLAYER_EXPAND_KEY, 'press');
    const unknown = createStore();
    loadPlayerBarStyle(unknown, storage);
    expect(unknown.get(playerExpandAtom)).toBe('hover');
  });
});

describe('resolvePlayerLayout', () => {
  it('宽窗里大档用经典、中小档用 LCD（标题栏恒为 LCD）', () => {
    for (const style of ['bottom', 'capsule'] as const) {
      expect(resolvePlayerLayout(style, 'large', WIDE)).toEqual({ skin: 'classic', size: 'large' });
      expect(resolvePlayerLayout(style, 'medium', WIDE)).toEqual({ skin: 'lcd', size: 'medium' });
      expect(resolvePlayerLayout(style, 'small', WIDE)).toEqual({ skin: 'lcd', size: 'small' });
    }
    for (const size of ['large', 'medium', 'small'] as const)
      expect(resolvePlayerLayout('titlebar', size, WIDE)).toEqual({ skin: 'lcd', size });
  });

  it('底部通栏：窗口窄于 1008 时用经典样式，档位不变', () => {
    for (const tier of ['tight', 'hidden'] as const)
      for (const size of ['large', 'medium', 'small'] as const)
        expect(resolvePlayerLayout('bottom', size, { ...WIDE, tier })).toEqual({
          skin: 'classic',
          size,
        });
  });

  it('标题栏：窗口不够宽时大档用中档，其余档不变', () => {
    expect(resolvePlayerLayout('titlebar', 'large', { ...WIDE, roomy: false })).toEqual({
      skin: 'lcd',
      size: 'medium',
    });
    expect(resolvePlayerLayout('titlebar', 'small', { ...WIDE, roomy: false })).toEqual({
      skin: 'lcd',
      size: 'small',
    });
  });

  it('胶囊：内容卡不够宽时是药丸（经典样式），大档用中档', () => {
    const narrow = { ...WIDE, cardRoomy: false };
    expect(resolvePlayerLayout('capsule', 'large', narrow)).toEqual({
      skin: 'classic',
      size: 'medium',
    });
    expect(resolvePlayerLayout('capsule', 'medium', narrow)).toEqual({
      skin: 'classic',
      size: 'medium',
    });
    expect(resolvePlayerLayout('capsule', 'small', narrow)).toEqual({
      skin: 'classic',
      size: 'small',
    });
  });
});

describe('capsuleHeightOf', () => {
  it('经典 56、64、100，LCD 60、72、80', () => {
    expect(
      (['small', 'medium', 'large'] as const).map((size) =>
        capsuleHeightOf({ skin: 'classic', size }),
      ),
    ).toEqual([56, 64, 100]);
    expect(
      (['small', 'medium', 'large'] as const).map((size) => capsuleHeightOf({ skin: 'lcd', size })),
    ).toEqual([60, 72, 80]);
  });

  it('药丸中档（窄窗里的缺省胶囊）是 64，与换版式之前一致', () => {
    expect(capsuleHeightOf({ skin: 'classic', size: 'medium' })).toBe(64);
  });

  it('顶部悬浮栏：宽窗里没有胶囊，窄窗换成胶囊；各栏的排法与悬浮栏相同', () => {
    for (const wide of [true, false]) {
      const shell = playerShellOf('overhead', wide);
      expect(shell).toEqual({ ...playerShellOf('capsule', wide), overhead: wide, capsule: !wide });
    }
  });
});
