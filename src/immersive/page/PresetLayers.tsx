import { useAtomValueRawSync, useStore } from 'jotai/react';
import { Activity, Suspense, lazy, useLayoutEffect, useState, type ComponentType } from 'react';
import { usePresence } from '../../kit/usePresence.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { useQueueCover } from '../../playback/queue/useQueueCover.ts';
import { coverPathOf } from '../../covers/coverPath.ts';
import { artworkRequestSize } from '../../host/artworkSize.ts';
import { coverflowLayout } from '../scene/coverflowSlots.ts';
import { loadStyle } from '../jewel-case/arrangement.ts';
import { FOCUS } from '../presets/presets.ts';
import { sceneLayoutAtom } from '../scene/sceneActions.ts';
import { useSceneFrame } from '../scene/sceneContext.ts';
import type { StoredOptions } from '../scene/presetOptions.ts';
import type { PresetTemplateProps } from '../scene/presetTemplate.ts';
import type { SceneView } from '../scene/sceneState.ts';
import { ModeKeys } from './ModeKeys.tsx';
import { editOpenAtom } from './editSession.ts';
import styles from './PresetLayers.module.css';
import { loadedStage, loadStage } from './stageLoader.ts';

/** Coverflow 舞台退场最长要走多久（毫秒），与舞台里的退场编排一致 */
const STAGE_EXIT_MS = 700;

// 三维渲染库到要进 Coverflow 时才下载（`stageLoader.ts`）
const LazyStage = lazy(() => loadStage().then((module) => ({ default: module.JewelCaseStage })));

export interface PresetLayersProps {
  readonly Template: ComponentType<PresetTemplateProps>;
  readonly view: SceneView;
  /** 当前预设的用户存档 */
  readonly stored?: StoredOptions;
  /** 聚焦歌词的用户存档 */
  readonly focusStored?: StoredOptions;
}

/**
 * 预设场景双层布局容器
 *
 * 叠加当前预设模板、聚焦歌词与 Coverflow 的三维舞台，样式偏好在舞台挂上之前读好。
 * 进入模式时通过 Activity 隐藏预设模板而不卸载，保留歌词等组件生命周期；退出模式时为舞台预留退场动画时长。
 * 设置编辑开着时模板不接指针与焦点：画面上的点击由编辑层接管，是选对象，不是播放或跳转
 */
export function PresetLayers({ Template, view, stored, focusStored }: PresetLayersProps) {
  const current = useAtomValueRawSync(currentTrackAtom);
  const store = useStore();
  const mode = useAtomValueRawSync(sceneLayoutAtom).mode;
  useLayoutEffect(() => loadStyle(store), [store]);
  const shown = mode === 'coverflow';
  const editing = useAtomValueRawSync(editOpenAtom);
  // 换到聚焦歌词时没有封面可飞回去，舞台不播退场，随整页的旧画面淡出
  const stage = usePresence(shown, mode === 'focus' ? 0 : STAGE_EXIT_MS);
  // 挂上舞台时已预先加载好就直接用，不经 Suspense 挂起；挂着期间不换，换了组件舞台会重挂
  const [picked, pick] = useState<{
    readonly mounted: boolean;
    readonly Stage: ComponentType<{ readonly leaving: boolean }>;
  }>({ mounted: false, Stage: LazyStage });
  if (picked.mounted !== stage.mounted)
    pick({ mounted: stage.mounted, Stage: loadedStage()?.JewelCaseStage ?? LazyStage });
  const { Stage } = picked;
  // 预先请求当前曲目按平面封面显示尺寸的图：进 Coverflow 时临时封面一挂上就有图，视图过渡开始那一帧画面完整
  const frame = useSceneFrame();
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  useQueueCover(coverPathOf(current), artworkRequestSize(coverflowLayout(frame).cover, ratio));
  return (
    <>
      <Activity mode={mode === 'none' ? 'visible' : 'hidden'}>
        <div className={styles.template} inert={editing}>
          <Template scene={view} stored={stored} />
        </div>
      </Activity>
      {mode === 'focus' && (
        <div className={styles.template} inert={editing}>
          <FOCUS.Template scene={view} stored={focusStored} />
        </div>
      )}
      {stage.mounted && (
        <Suspense>
          <Stage leaving={!shown} />
        </Suspense>
      )}
      <ModeKeys />
    </>
  );
}
