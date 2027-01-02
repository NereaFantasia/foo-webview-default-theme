// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, onTestFinished } from 'vitest';
import { trackArtworkKey } from '../../../../src/covers/trackArtwork.ts';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { albumShelfKey } from '../../../../src/immersive/jewel-case/albumShelf.ts';
import { setStyle } from '../../../../src/immersive/jewel-case/arrangement.ts';
import { enterEdit } from '../../../../src/immersive/page/editSession.ts';
import { JewelCaseStage } from '../../../../src/immersive/page/JewelCaseStage.tsx';
import { PresetLayers } from '../../../../src/immersive/page/PresetLayers.tsx';
import {
  createSceneActions,
  sceneStateAtom,
} from '../../../../src/immersive/scene/sceneActions.ts';
import {
  SceneActionsContext,
  SceneFrameContext,
} from '../../../../src/immersive/scene/sceneContext.ts';
import {
  deriveSceneView,
  type SceneMode,
  type SceneView,
} from '../../../../src/immersive/scene/sceneState.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { litBeatsKey } from '../../../../src/playback/litBeats.ts';
import {
  desktopLyricsKey,
  startDesktopLyrics,
} from '../../../../src/lyrics/desktop/desktopLyrics.ts';
import { onlineListsKey, startOnlineLists } from '../../../../src/playback/onlineLists.ts';
import { currentTrackAtom } from '../../../../src/playback/playback.ts';
import { accentRampAtom } from '../../../../src/theme/accentState.ts';
import { fontChoiceAtom } from '../../../../src/theme/fontChoice.ts';
import { createMemoryConfigWriter } from '../../../fixtures/dataWriter.ts';
import { startSceneEnv, type SceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneLyrics } from '../../../fixtures/sceneLyrics.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { hostArtwork } from '../../../fixtures/trackArtwork.ts';

// 宿主的两层：预设的模板，和 Coverflow 模式的舞台。模板在模式里被 Activity 藏起，静态渲染里藏起的内容不出；
// 舞台按需加载，在静态渲染里只出 Suspense 的空位，舞台自己的内容另外直接画

function Template({ scene }: { scene: SceneView }) {
  return <div data-scene-element="cover" data-page={scene.page} />;
}

async function start(): Promise<SceneEnv> {
  const env = await startSceneEnv();
  await startSceneQueue(env);
  // 舞台底部的播放栏有进度条的歌词预览与桌面歌词键，按应用里的装配接上这两项服务
  const lyrics = await startSceneLyrics(env, null);
  const desktop = startDesktopLyrics(
    env.store,
    {
      lyrics: { ...lyrics.service, seek: lyrics.seek },
      track: currentTrackAtom,
      ramp: accentRampAtom,
      shown: atom(false),
      process: atom((get) => {
        const { optimize, maskMode, maskChar, overscan } = get(lyrics.display.display);
        return { optimize, maskMode, maskChar, overscan };
      }),
      font: fontChoiceAtom,
      translate: translateAtom,
      writer: createMemoryConfigWriter(env.host.fb),
      menuIcon: () => undefined,
      page: 'desktop-lyrics.html',
    },
    env.host.fb,
  );
  onTestFinished(() => desktop.dispose());
  env.bind(bindService(desktopLyricsKey, desktop));
  env.play(makeTrack());
  await flush();
  return env;
}

/** 在 `mode` 模式里画出 `element`；`browsed` 是 Coverflow 里浏览着的条目键，null 是跟随正在播放 */
function renderIn(
  env: SceneEnv,
  mode: SceneMode,
  element: (view: SceneView) => ReactElement,
  browsed: string | null = null,
): string {
  const actions = createSceneActions(env.store, (update) => update());
  actions.setMode(mode);
  actions.browse(browsed);
  const view = deriveSceneView(
    env.store.get(sceneStateAtom),
    { lyrics: 'present', sidebarFits: true, searching: false },
    null,
  );
  return env.render(
    createElement(
      SceneActionsContext,
      { value: actions },
      createElement(
        SceneFrameContext,
        { value: { width: 1280, height: 800, visible: true, degraded: false } },
        element(view),
      ),
    ),
  );
}

const render = (env: SceneEnv, mode: SceneMode) =>
  renderIn(env, mode, (view) => createElement(PresetLayers, { Template, view }));

// 舞台要的媒体库数据：给一份空的，队列的曲目也找不到所在的专辑
const NO_SHELF = {
  albums: atom({
    status: 'idle' as const,
    enabled: true,
    albums: [],
    sort: 'albumArtist' as const,
    sections: [],
  }),
  playing: atom(null),
  tracks: atom(new Map()),
  wantTracks: () => () => {},
  albumOf: atom(() => () => null),
  readAlbum: () => Promise.resolve([]),
  play: () => Promise.resolve(false),
  prepareMenu: () => {},
  prepareTrackMenu: () => {},
  statsAvailable: atom(null),
  syncStats: () => {},
};

function renderStage(env: SceneEnv, browsed: string | null = null): string {
  env.bind(bindService(trackArtworkKey, hostArtwork(env.store, env.host.fb)));
  env.bind(bindService(albumShelfKey, NO_SHELF));
  // 播放栏里随拍亮起的光订拍点；静态渲染不跑订阅，给一个空的
  env.bind(bindService(litBeatsKey, { watch: () => () => {}, dispose: () => {} }));
  const noBackend = () => Promise.reject(new Error('单测没有后端'));
  const lists = startOnlineLists(env.store, { list: noBackend, savedList: noBackend });
  onTestFinished(() => lists.dispose());
  env.bind(bindService(onlineListsKey, lists));
  return renderIn(
    env,
    'coverflow',
    () => createElement(JewelCaseStage, { leaving: false }),
    browsed,
  );
}

const KEY = /<button[^>]*data-coverflow-key[^>]*>/;

describe('PresetLayers', () => {
  it('不在 Coverflow 里：只有预设的模板，没有舞台，Coverflow 键松着', async () => {
    const env = await start();
    const html = render(env, 'none');
    expect(html).toContain('data-scene-element="cover"');
    expect(html).not.toContain('data-stage="coverflow"');
    expect(html.match(KEY)?.[0]).toContain('aria-pressed="false"');
  });

  it('Coverflow 里：预设的模板被藏起，Coverflow 键按下', async () => {
    const env = await start();
    const html = render(env, 'coverflow');
    expect(html).not.toContain('data-scene-element="cover"');
    expect(html.match(KEY)?.[0]).toContain('aria-pressed="true"');
  });

  it('设置的编辑开着时模板不接指针与焦点（外层挂 inert），关着时照常', async () => {
    const env = await start();
    const template = /<div[^>]*>(?=<div data-scene-element="cover")/;
    expect(render(env, 'none').match(template)?.[0]).not.toContain('inert');
    enterEdit(env.store);
    expect(render(env, 'none').match(template)?.[0]).toContain('inert');
  });

  it('Coverflow 键有名字', async () => {
    const env = await start();
    expect(render(env, 'none').match(KEY)?.[0]).toMatch(/aria-label="Coverflow"/);
  });
});

describe('JewelCaseStage', () => {
  it('底部有播放栏：进度行与控制组接过预设的共享名字，进出模式时从预设里滑进栏里', async () => {
    const env = await start();
    const html = renderStage(env);
    expect(html).toContain('view-transition-name:scene-progress');
    expect(html).toContain('view-transition-name:scene-transport');
  });

  it('播放栏正中是正在播放的显示屏；控制组没有「添加到」与「停止」，它们在正在播放菜单里', async () => {
    const env = await start();
    const html = renderStage(env);
    expect(html).toContain('data-now-playing');
    expect(html).toContain('data-player-key="next"');
    expect(html).not.toContain('data-player-key="add"');
    expect(html).not.toContain('data-player-key="stop"');
  });

  it('平面封面浏览别处时，封面下的主副标题显示并带共享名字 scene-info', async () => {
    const env = await start();
    const html = renderStage(env, 'elsewhere');
    expect(html).toMatch(/data-shown[^>]*view-transition-name:scene-info/);
  });

  it('跟随正在播放时主副标题藏起、不带共享名字：播放栏里已经有这一首', async () => {
    const env = await start();
    expect(renderStage(env)).not.toContain('scene-info');
  });

  it('给读屏软件的列表：名为 Coverflow，指着选中的那首，选项名是曲名', async () => {
    const env = await start();
    const html = renderStage(env);
    const list = html.match(/<div[^>]*role="listbox"[^>]*>/)?.[0] ?? '';
    expect(list).toContain('aria-label="Coverflow"');
    const active = list.match(/aria-activedescendant="([^"]+)"/)?.[1];
    expect(active).toBeTruthy();
    expect(html).toMatch(
      new RegExp(
        `id="${active}"[^>]*role="option"[^>]*aria-selected="true"[^>]*aria-label="Feather"`,
      ),
    );
  });

  it('CD 盒样式浏览别处时也没有主副标题', async () => {
    const env = await start();
    setStyle(env.store, 'stairs');
    expect(renderStage(env, 'elsewhere')).not.toContain('scene-info');
  });
});
