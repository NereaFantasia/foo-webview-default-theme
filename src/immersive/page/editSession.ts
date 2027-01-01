import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import {
  backdropChoiceAtom,
  backdropOptionsAtom,
  chooseBackdrop,
  restoreBackdropOptions,
} from '../backdrop/backdropState.ts';
import {
  axisAtom,
  grooveAtom,
  mirrorAtom,
  setAxis,
  setGroove,
  setMirror,
  setSpin,
  setStyle,
  spinAtom,
  styleAtom,
} from '../jewel-case/arrangement.ts';
import { PAPERS, paperShowAtom, showPaper, type PaperShow } from '../jewel-case/papers.ts';
import type { LyricsDisplayService } from '../../lyrics/lyricsDisplay.ts';
import type { LyricsMotionService } from '../../lyrics/lyricsMotion.ts';
import { choosePerfOverlay, perfOverlayEnabledAtom } from '../perf/perfOverlay.ts';
import { choosePresetId, presetIdAtoms, type PresetOrientation } from '../scene/sceneActions.ts';
import {
  collapseWithoutLyricsPref,
  presetOptionsPref,
  startPagePref,
} from '../scene/scenePrefs.ts';
import {
  chooseImmersiveFpsCap,
  chooseImmersiveHostFullscreen,
  chooseImmersiveScene,
  chooseImmersiveTerrain,
  chooseImmersiveWash,
  chooseOnlineAnalysis,
  chooseWaveformMode,
  immersiveFpsCapAtom,
  immersiveHostFullscreenAtom,
  immersiveSceneAtom,
  immersiveTerrainAtom,
  immersiveWashAtom,
  onlineAnalysisAtom,
  waveformModeAtom,
} from './immersivePrefs.ts';

/**
 * 沉浸视图的设置编辑：开没开、停在哪个内页、指着哪一项、进入时记下的值
 *
 * 只在本次运行里记着，不存档：离开视图按「完成」结束，下次进来不在编辑里；每次进编辑都从首层开始。
 * 改动是即时写存档的，「取消」把进入时记下的各项写回去（只写变了的）。编辑状态只给宿主用，元素不读它
 */

/** 各场景自己定义的内页；预设的各组用组的标题键作标识 */
export const EDIT_BACKGROUND = 'background';
export const EDIT_LYRICS = 'lyrics';
export const EDIT_WAVEFORM = 'waveform';
export const EDIT_COVERFLOW_SHOW = 'coverflow-show';

/** 写回预设的办法：在预设场景里走场景动作（带场景过渡），不在时直接写偏好 */
export type SwitchPreset = (orientation: PresetOrientation, id: string) => void;

interface Plan {
  readonly restore: (switchPreset?: SwitchPreset) => void;
}

const openAtom = atom(false);
const pageAtom = atom<string | null>(null);
const pointedAtom = atom<string | null>(null);
const planAtom = atom<Plan | null>(null);

export const editOpenAtom: Atom<boolean> = atom((get) => get(openAtom));
/** 停在哪个内页；首层时为 null */
export const editPageAtom: Atom<string | null> = atom((get) => get(pageAtom));
/** 指针指着的可调项：画面上的线与面板里的行都写、都读，指到一边，另一边一起亮 */
export const editPointedAtom: Atom<string | null> = atom((get) => get(pointedAtom));

const ORIENTATIONS: readonly PresetOrientation[] = ['landscape', 'portrait'];

/** 记下一项此刻的值，返回写回它的函数；值没变时不写 */
function keep<T>(store: Store, source: Atom<T>, write: (store: Store, value: T) => unknown) {
  const value = store.get(source);
  return () => {
    if (!Object.is(store.get(source), value)) write(store, value);
  };
}

function restorePapers(store: Store, kept: PaperShow) {
  for (const paper of PAPERS) {
    if (store.get(paperShowAtom)[paper] !== kept[paper]) showPaper(store, paper, kept[paper]);
  }
}

/** 「歌词」内页改动的两项服务。歌词偏好存在宿主 config，只能经服务写回 */
export interface LyricsEditServices {
  readonly display: Pick<LyricsDisplayService, 'views' | 'updateView'>;
  readonly motion: Pick<LyricsMotionService, 'views' | 'customize' | 'choosePreset'>;
}

function keepLyrics(store: Store, { display, motion }: LyricsEditServices) {
  return [
    keep(store, display.views.immersive, (_, value) => display.updateView('immersive', value)),
    // `customize` 会切换到自定义档，参数写回后再选回原来的档
    keep(store, motion.views.immersive.pref, (_, { preset, custom }) => {
      motion.customize(custom, 'immersive');
      motion.choosePreset(preset, 'immersive');
    }),
  ];
}

/** 编辑能改到的全部偏好：视图样式、预设与它的可调项、共用两项、背景与它的可调项、性能、图纸的几项、Coverflow 的几项、歌词 */
function snapshot(store: Store, lyrics?: LyricsEditServices): Plan {
  const prefs = [
    keep(store, immersiveSceneAtom, chooseImmersiveScene),
    keep(store, presetOptionsPref.atom, presetOptionsPref.set),
    keep(store, collapseWithoutLyricsPref.atom, collapseWithoutLyricsPref.set),
    keep(store, startPagePref.atom, startPagePref.set),
    keep(store, backdropChoiceAtom, chooseBackdrop),
    keep(store, backdropOptionsAtom, restoreBackdropOptions),
    keep(store, immersiveHostFullscreenAtom, chooseImmersiveHostFullscreen),
    keep(store, immersiveFpsCapAtom, chooseImmersiveFpsCap),
    keep(store, perfOverlayEnabledAtom, choosePerfOverlay),
    keep(store, immersiveWashAtom, chooseImmersiveWash),
    keep(store, immersiveTerrainAtom, chooseImmersiveTerrain),
    keep(store, waveformModeAtom, chooseWaveformMode),
    keep(store, onlineAnalysisAtom, chooseOnlineAnalysis),
    keep(store, styleAtom, setStyle),
    keep(store, mirrorAtom, setMirror),
    keep(store, grooveAtom, setGroove),
    keep(store, spinAtom, setSpin),
    keep(store, axisAtom, setAxis),
    keep(store, paperShowAtom, restorePapers),
    ...(lyrics ? keepLyrics(store, lyrics) : []),
  ];
  const presets = ORIENTATIONS.map((orientation) => ({
    orientation,
    id: store.get(presetIdAtoms[orientation]),
  }));
  return {
    restore(switchPreset) {
      for (const write of prefs) write();
      for (const { orientation, id } of presets) {
        if (store.get(presetIdAtoms[orientation]) === id) continue;
        if (switchPreset) switchPreset(orientation, id);
        else choosePresetId(store, orientation, id);
      }
    },
  };
}

/** 进入编辑：记下此刻的值；已经在编辑里时什么也不做 */
export function enterEdit(store: Store, lyrics?: LyricsEditServices): void {
  if (store.get(openAtom)) return;
  store.set(planAtom, snapshot(store, lyrics));
  openEditPage(store, null);
  store.set(openAtom, true);
}

/** 「完成」与 Esc：保留改动，退出编辑 */
export function finishEdit(store: Store): void {
  store.set(openAtom, false);
  store.set(planAtom, null);
}

/** 「取消」：把进入时记下的值写回去，再退出编辑 */
export function cancelEdit(store: Store, switchPreset?: SwitchPreset): void {
  store.get(planAtom)?.restore(switchPreset);
  finishEdit(store);
}

/** 进入内页；给 null 回首层 */
export function openEditPage(store: Store, id: string | null): void {
  store.set(pageAtom, id);
  store.set(pointedAtom, null);
}

/** 指针进入或离开一项。离开时只清自己写的，不清随后指到的那一项 */
export function pointEditOption(store: Store, key: string, pointed: boolean): void {
  if (pointed) store.set(pointedAtom, key);
  else if (store.get(pointedAtom) === key) store.set(pointedAtom, null);
}
