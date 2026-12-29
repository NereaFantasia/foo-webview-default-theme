import { fb } from 'foo-webview-sdk/bridge';
import { createStore } from 'jotai/vanilla';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeImmersivePrefs } from '../../../src/app/immersivePrefs.ts';
import { backdropFlowSpeed } from '../../../src/immersive/backdrop/backdropOptions.ts';
import {
  backdropChoiceAtom,
  backdropOptionsAtom,
} from '../../../src/immersive/backdrop/backdropState.ts';
import { paintFpsCap, setPaintFpsCap } from '../../../src/immersive/frame/frameScheduler.ts';
import {
  chooseImmersiveFpsCap,
  chooseImmersiveHostFullscreen,
  chooseImmersiveTerrain,
  chooseImmersiveWash,
  chooseWaveformMode,
  immersiveFpsCapAtom,
  immersiveHostFullscreenAtom,
  immersiveKeepAwakeAtom,
  immersiveSceneAtom,
  immersiveTerrainAtom,
  immersiveWashAtom,
  waveformModeAtom,
} from '../../../src/immersive/page/immersivePrefs.ts';
import {
  choosePerfOverlay,
  perfOverlayEnabledAtom,
} from '../../../src/immersive/perf/perfOverlay.ts';
import { sidePairPref, toolbarCollapsedPref } from '../../../src/immersive/scene/scenePrefs.ts';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import type { Store } from '../../../src/kit/store.ts';

const saved = {
  'default-theme.immersive.terrain.v1': 'off',
  'default-theme.immersive.wash.v1': 'static',
  'default-theme.immersive.hostFullscreen.v1': 'on',
  'default-theme.immersive.keepAwake.v1': 'on',
  'default-theme.immersive.fpsCap.v1': '60',
  'default-theme.immersive.waveformMode.v1': 'lanes',
  'default-theme.immersive.scene.v1': 'paper',
  'default-theme.immersive.onlineAnalysis.v1': 'segments',
  'default-theme.immersive.perfOverlay.v1': 'on',
  'default-theme.immersive.backdrop.v1': 'titanium',
  'default-theme.immersive.backdropOptions.v1': '{"flowSpeed":130}',
  'default-theme.immersive.startPage.v1': 'queue',
  'default-theme.immersive.presetOptions.v1': '{}',
  'default-theme.immersive.presetLandscape.v1': 'split',
  'default-theme.immersive.presetPortrait.v1': 'split',
  'default-theme.immersive.collapseWithoutLyrics.v1': 'on',
  'default-theme.immersive.lyricsToolbarCollapsed.v1': 'on',
  'default-theme.immersive.coverflow.sidePair.v1': 'on',
};

function prefs(store: Store) {
  return {
    terrain: store.get(immersiveTerrainAtom),
    wash: store.get(immersiveWashAtom),
    fullscreen: store.get(immersiveHostFullscreenAtom),
    keepAwake: store.get(immersiveKeepAwakeAtom),
    fps: store.get(immersiveFpsCapAtom),
    waveform: store.get(waveformModeAtom),
    scene: store.get(immersiveSceneAtom),
    perf: store.get(perfOverlayEnabledAtom),
    backdrop: store.get(backdropChoiceAtom),
    flowSpeed: backdropFlowSpeed(store.get(backdropOptionsAtom)),
    toolbarCollapsed: store.get(toolbarCollapsedPref.atom),
    sidePair: store.get(sidePairPref.atom),
  };
}

afterEach(() => {
  installPrefStorage(null);
  setPaintFpsCap(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('沿用十八个存储键，按 store 初始化一次，新 store 独立加载', () => {
  const map = new Map(Object.entries(saved));
  const getItem = vi.fn((key: string) => map.get(key) ?? null);
  const setItem = vi.fn();
  installPrefStorage({ getItem, setItem });
  const store = createStore();
  initializeImmersivePrefs(store);
  expect(prefs(store)).toEqual({
    terrain: false,
    wash: 'static',
    fullscreen: true,
    keepAwake: true,
    fps: 60,
    waveform: 'lanes',
    scene: 'paper',
    perf: true,
    backdrop: 'titanium',
    flowSpeed: 130,
    toolbarCollapsed: true,
    sidePair: true,
  });
  expect(new Set(getItem.mock.calls.map(([key]) => key))).toEqual(new Set(Object.keys(saved)));
  expect(getItem).toHaveBeenCalledTimes(18);
  expect(setItem).not.toHaveBeenCalled();
  expect(paintFpsCap()).toBe(60);
  initializeImmersivePrefs(store);
  expect(getItem).toHaveBeenCalledTimes(18);
  const another = createStore();
  initializeImmersivePrefs(another);
  expect(prefs(another)).toEqual(prefs(store));
  expect(getItem).toHaveBeenCalledTimes(36);
});

it('先改设置但存储写入失败，再初始化不能用旧存档覆盖当前值', () => {
  const map = new Map(Object.entries(saved));
  const getItem = vi.fn((key: string) => map.get(key) ?? null);
  installPrefStorage({
    getItem,
    setItem: () => {
      throw new Error('denied');
    },
  });
  const store = createStore();
  initializeImmersivePrefs(store);
  chooseImmersiveTerrain(store, true);
  chooseImmersiveWash(store, 'off');
  chooseImmersiveHostFullscreen(store, false);
  chooseImmersiveFpsCap(store, 144);
  chooseWaveformMode(store, 'weighted');
  choosePerfOverlay(store, false);
  initializeImmersivePrefs(store);
  expect(prefs(store)).toEqual({
    terrain: true,
    wash: 'off',
    fullscreen: false,
    keepAwake: true,
    fps: 144,
    waveform: 'weighted',
    scene: 'paper',
    perf: false,
    backdrop: 'titanium',
    flowSpeed: 130,
    toolbarCollapsed: true,
    sidePair: true,
  });
  expect(getItem).toHaveBeenCalledTimes(18);
  expect(paintFpsCap()).toBe(144);
});

it('存储不可用时仅第一次采用缺省，之后保留本次运行中的修改', () => {
  installPrefStorage(null);
  const store = createStore();
  initializeImmersivePrefs(store);
  chooseImmersiveTerrain(store, false);
  chooseImmersiveHostFullscreen(store, true);
  choosePerfOverlay(store, true);
  const changed = prefs(store);
  initializeImmersivePrefs(store);
  expect(prefs(store)).toEqual(changed);
  expect(changed).toMatchObject({ terrain: false, fullscreen: true, perf: true });
});

it('读取全屏、背景和小窗开关不启动宿主任务、Worker、音频上下文或帧循环', () => {
  installPrefStorage({
    getItem: (key) => new Map(Object.entries(saved)).get(key) ?? null,
    setItem: vi.fn(),
  });
  const full = vi.spyOn(fb.ui, 'enterFullscreen');
  const spectrum = vi.spyOn(fb.audio, 'subscribeSpectrum');
  const stream = vi.spyOn(fb.audio, 'subscribeStream');
  const decode = vi.spyOn(fb.audio, 'decodePcm');
  const waveform = vi.spyOn(fb.audio, 'generateFullWaveform');
  const create = vi.fn(() => {
    throw new Error('不应创建资源');
  });
  for (const name of ['Worker', 'AudioContext', 'OfflineAudioContext', 'requestAnimationFrame']) {
    vi.stubGlobal(name, create);
  }
  vi.stubGlobal('document', { createElement: create });
  initializeImmersivePrefs(createStore());
  expect(create).not.toHaveBeenCalled();
  for (const call of [full, spectrum, stream, decode, waveform])
    expect(call).not.toHaveBeenCalled();
});
