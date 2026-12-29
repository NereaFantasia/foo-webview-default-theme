// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { useSceneView } from '../../../../src/immersive/page/useSceneView.ts';
import {
  createSceneActions,
  resetScene,
  sceneStateAtom,
} from '../../../../src/immersive/scene/sceneActions.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

// hook 按引用比较状态，每次渲染给同一份
const LAYOUT = { page: 'lyrics', sidebar: 'auto', mode: 'none' } as const;
const ENV = { lyrics: 'absent', sidebarFits: true, searching: false } as const;
const APPLY = (update: () => void) => update();

function Probe() {
  useSceneView(LAYOUT, ENV, APPLY);
  return null;
}

describe('useSceneView', () => {
  it('手动展开的侧栏在换曲后退回自动；同一首改标签不退', async () => {
    const env = await startSceneEnv();
    const first = makeTrack({ path: 'file://E:/Music/A/01.flac', title: 'A' });
    await act(async () => {
      env.play(first);
      await flush();
    });
    resetScene(env.store, 'lyrics');
    env.mount(<Probe />);
    const sidebar = () => env.store.get(sceneStateAtom).sidebar;
    act(() => createSceneActions(env.store, (update) => update()).setSidebar('open'));
    await act(async () => {
      env.edit({ ...first, title: 'A2' });
      await flush();
    });
    expect(sidebar()).toBe('open');
    await act(async () => {
      env.play(makeTrack({ path: 'file://E:/Music/B/02.flac', title: 'B' }));
      await flush();
    });
    expect(sidebar()).toBe('auto');
  });
});
