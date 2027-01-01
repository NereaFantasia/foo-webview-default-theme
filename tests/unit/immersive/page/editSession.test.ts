import { createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  backdropChoiceAtom,
  backdropOptionsAtom,
  chooseBackdrop,
  chooseBackdropFlowSpeed,
} from '../../../../src/immersive/backdrop/backdropState.ts';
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
} from '../../../../src/immersive/jewel-case/arrangement.ts';
import { paperShowAtom, showPaper } from '../../../../src/immersive/jewel-case/papers.ts';
import {
  cancelEdit,
  editOpenAtom,
  editPageAtom,
  editPointedAtom,
  enterEdit,
  finishEdit,
  openEditPage,
  pointEditOption,
} from '../../../../src/immersive/page/editSession.ts';
import {
  chooseImmersiveScene,
  immersiveSceneAtom,
} from '../../../../src/immersive/page/immersivePrefs.ts';
import { createSceneActions, presetIdAtoms } from '../../../../src/immersive/scene/sceneActions.ts';
import { presetOptionsPref } from '../../../../src/immersive/scene/scenePrefs.ts';
import { startLyricsDisplay } from '../../../../src/lyrics/lyricsDisplay.ts';
import { startLyricsMotion } from '../../../../src/lyrics/lyricsMotion.ts';
import { createMemoryConfigWriter } from '../../../fixtures/dataWriter.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

// 设置编辑的「完成」与「取消」：改动即时写存档，「取消」把进入时的值写回去

function setup() {
  const store = createStore();
  const actions = createSceneActions(store, (update) => update());
  return { store, actions };
}

describe('设置编辑', () => {
  it('取消：编辑里改过的预设可调项、背景、视图样式都回到进入时的值，编辑关上', () => {
    const { store } = setup();
    presetOptionsPref.set(store, { bleed: { blur: 12 } }, null);
    chooseImmersiveScene(store, 'presets', null);
    enterEdit(store);
    expect(store.get(editOpenAtom)).toBe(true);
    presetOptionsPref.set(store, { bleed: { blur: 4, coverWidth: 64 } }, null);
    chooseBackdrop(store, 'titanium', null);
    chooseBackdropFlowSpeed(store, 150, null);
    chooseImmersiveScene(store, 'paper', null);
    cancelEdit(store);
    expect(store.get(editOpenAtom)).toBe(false);
    expect(store.get(presetOptionsPref.atom)).toEqual({ bleed: { blur: 12 } });
    expect(store.get(backdropChoiceAtom)).toBe('mesh');
    expect(store.get(backdropOptionsAtom).flowSpeed).toBeUndefined();
    expect(store.get(immersiveSceneAtom)).toBe('presets');
  });

  it('取消：沉浸视图的歌词偏好与动效档位也回到进入时的值，自定义档的参数一并还原', async () => {
    const { store } = setup();
    const host = installFakeHost();
    const writer = createMemoryConfigWriter(host.fb);
    const display = startLyricsDisplay(store, host.fb, writer);
    const motion = startLyricsMotion(store, host.fb, writer);
    onTestFinished(display.dispose);
    onTestFinished(motion.dispose);
    await Promise.all([display.ready, motion.ready]);
    await display.updateView('immersive', { restFade: 60 });
    const before = store.get(motion.views.immersive.pref);
    enterEdit(store, { display, motion });
    await display.updateView('immersive', { restFade: 30, backdropDim: 0 });
    motion.customize({ blur: false }, 'immersive');
    cancelEdit(store);
    expect(store.get(display.views.immersive)).toMatchObject({ restFade: 60, backdropDim: 25 });
    expect(store.get(motion.views.immersive.pref)).toEqual(before);
  });

  it('完成：改动保留，编辑关上；之后再取消也不会写回', () => {
    const { store } = setup();
    enterEdit(store);
    presetOptionsPref.set(store, { bleed: { blur: 4 } }, null);
    finishEdit(store);
    cancelEdit(store);
    expect(store.get(editOpenAtom)).toBe(false);
    expect(store.get(presetOptionsPref.atom)).toEqual({ bleed: { blur: 4 } });
  });

  it('已经在编辑里再进入一次：保留第一次记下的值', () => {
    const { store } = setup();
    enterEdit(store);
    presetOptionsPref.set(store, { bleed: { blur: 4 } }, null);
    enterEdit(store);
    cancelEdit(store);
    expect(store.get(presetOptionsPref.atom)).toEqual({});
  });

  it('取消时换回预设：给了场景动作就走它（带场景过渡），没给就直接写', () => {
    const { store, actions } = setup();
    enterEdit(store);
    actions.switchPreset('landscape', 'bleed', null);
    const switchPreset = vi.fn();
    cancelEdit(store, switchPreset);
    expect(switchPreset).toHaveBeenCalledWith('landscape', '');

    enterEdit(store);
    actions.switchPreset('landscape', 'split', null);
    cancelEdit(store);
    expect(store.get(presetIdAtoms.landscape)).toBe('bleed');
  });

  it('取消：Coverflow 的样式、律动、光盘旋转、时间轴与纸件回到进入时的值，没改的镜像照旧', () => {
    const { store } = setup();
    setMirror(store, true);
    enterEdit(store);
    setStyle(store, 'shelf');
    setGroove(store, false);
    setSpin(store, false);
    setAxis(store, false);
    showPaper(store, 'back', false);
    cancelEdit(store);
    expect(store.get(styleAtom)).toBe('flat');
    expect(store.get(grooveAtom)).toBe(true);
    expect(store.get(spinAtom)).toBe(true);
    expect(store.get(axisAtom)).toBe(true);
    expect(store.get(paperShowAtom)).toEqual({ cover: true, page: true, back: true });
    expect(store.get(mirrorAtom)).toBe(true);
  });

  it('每次进编辑都从首层开始', () => {
    const { store } = setup();
    enterEdit(store);
    openEditPage(store, 'immersive.group.mask');
    finishEdit(store);
    enterEdit(store);
    expect(store.get(editPageAtom)).toBeNull();
  });

  it('指着的项：离开上一项比进入下一项晚到时，不清掉下一项；换页时清掉', () => {
    const { store } = setup();
    pointEditOption(store, 'coverWidth', true);
    pointEditOption(store, 'sideStart', true);
    pointEditOption(store, 'coverWidth', false);
    expect(store.get(editPointedAtom)).toBe('sideStart');
    openEditPage(store, null);
    expect(store.get(editPointedAtom)).toBeNull();
  });
});
