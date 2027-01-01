// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { FocusPreset } from '../../../../src/immersive/presets/focus/FocusPreset.tsx';
import { createSceneActions } from '../../../../src/immersive/scene/sceneActions.ts';
import {
  SceneActionsContext,
  SceneFrameContext,
} from '../../../../src/immersive/scene/sceneContext.ts';
import { deriveSceneView } from '../../../../src/immersive/scene/sceneState.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { desktopLyricsKey } from '../../../../src/lyrics/desktop/desktopLyrics.ts';
import { litBeatsKey } from '../../../../src/playback/litBeats.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneLyrics, type SceneLyricsAnswer } from '../../../fixtures/sceneLyrics.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

// 聚焦歌词的结构：只有歌词与底部的播放栏，没有封面与侧栏

const FRAME = { width: 1280, height: 800, visible: true, degraded: false };
const SCENE = deriveSceneView(
  { page: 'queue', sidebar: 'open', mode: 'none' },
  { lyrics: 'present', sidebarFits: false, searching: false },
  null,
);

async function draw(answer: SceneLyricsAnswer): Promise<HTMLElement> {
  const env = await startSceneEnv();
  await startSceneQueue(env);
  await startSceneLyrics(env, answer);
  env.bind(
    bindService(litBeatsKey, { watch: () => () => {}, dispose: () => {} }),
    bindService(desktopLyricsKey, {
      state: atom({ status: 'closed' }),
      pref: atom({ locked: false }),
    } as never),
  );
  env.play(makeTrack({ title: '曲名', artist: '艺人' }));
  await flush();
  const actions = createSceneActions(env.store, (update) => update());
  const wrap = (child: ReactNode) =>
    createElement(
      SceneActionsContext,
      { value: actions },
      createElement(SceneFrameContext, { value: FRAME }, child),
    );
  const root = document.createElement('div');
  root.innerHTML = env.render(wrap(createElement(FocusPreset, { scene: SCENE })));
  return root;
}
const read = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-scene-element="focus-lyrics"] p')].map((p) => p.textContent);

describe('聚焦歌词的结构', () => {
  it('只有歌词与播放栏；没有封面、侧栏与侧栏的键', async () => {
    const root = await draw({ text: '[00:01]第一句\n[00:05]第二句', synced: true });
    const marks = [...root.querySelectorAll<HTMLElement>('[data-scene-element]')].map(
      ({ dataset }) => dataset['sceneElement'],
    );
    expect(marks).toEqual(['focus-lyrics']);
    expect(root.querySelector('[data-player-key="play"]')).not.toBeNull();
  });

  it('读屏软件读到整首歌词', async () => {
    expect(read(await draw({ text: '[00:01]第一句\n[00:05]第二句', synced: true }))).toEqual([
      '第一句',
      '第二句',
    ]);
  });

  it('没有歌词或只有纯文本时，显示曲名与艺人', async () => {
    expect(read(await draw(null))).toEqual(['曲名 艺人']);
    expect(read(await draw({ text: '第一句\n第二句', synced: false }))).toEqual(['曲名 艺人']);
  });
});
