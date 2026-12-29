import {
  ColorBackground20Regular,
  FullScreenMaximize20Regular,
  Gauge20Regular,
  Image20Regular,
  MountainTrail20Regular,
  SoundWaveCircle20Regular,
  TopSpeed20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useContext } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { ONLINE_ANALYSIS_CHOICES, type OnlineAnalysis } from '../../host/onlineAnalysis.ts';
import { useMediaQuery } from '../../kit/useMediaQuery.ts';
import { musicSourcesAtom } from '../../playback/musicStatus.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { backdropChoiceAtom, chooseBackdrop } from '../backdrop/backdropState.ts';
import type { BackdropChoice } from '../backdrop/backdropChoice.ts';
import { choosePerfOverlay, perfOverlayEnabledAtom } from '../perf/perfOverlay.ts';
import { PRESETS, fitsOrientation, presetFor } from '../presets/presets.ts';
import { choosePresetId, presetIdAtoms } from '../scene/sceneActions.ts';
import { SceneActionsContext } from '../scene/sceneContext.ts';
import { BackdropThumb, SceneThumb } from '../thumbnails/ViewThumbs.tsx';
import { WaveformThumb } from '../thumbnails/WaveformThumb.tsx';
import { WAVEFORM_MODES, type WaveformMode } from '../waveform/waveformModes.ts';
import { ChoiceCards } from './ChoiceCards.tsx';
import { EDIT_BACKGROUND, EDIT_WAVEFORM } from './editSession.ts';
import {
  FPS_CAPS,
  WASH_CHOICES,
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
  type WashChoice,
} from './immersivePrefs.ts';
import { LinkRow, SelectRow, SettingsSegment, SwitchRow } from './SettingsRows.tsx';

// 编辑面板里几种场景共用的几块。读写的都是设置页那一组偏好，两边改了互相看得到

const BACKDROP_LABELS: Readonly<Record<BackdropChoice, MessageKey>> = {
  mesh: 'settings.immersiveBackdropMesh',
  titanium: 'settings.immersiveBackdropTitanium',
  isolation: 'settings.immersiveBackdropIsolation',
  flow: 'settings.backgroundPalette',
  glitter: 'settings.immersiveBackdropGlitter',
  off: 'settings.immersiveBackdropOff',
};

/** 卡片里的先后：缺省的网格渐变排第一，纯色排最后 */
const BACKDROP_ORDER: readonly BackdropChoice[] = [
  'mesh',
  'flow',
  'glitter',
  'titanium',
  'isolation',
  'off',
];

const WASH_LABELS: Readonly<Record<WashChoice, MessageKey>> = {
  flow: 'settings.immersiveWashFlow',
  static: 'settings.immersiveWashStatic',
  off: 'settings.immersiveWashOff',
};

const WAVEFORM_LABELS: Readonly<Record<WaveformMode, MessageKey>> = {
  rms: 'immersive.waveformRms',
  weighted: 'immersive.waveformWeighted',
  midHigh: 'immersive.waveformMidHigh',
  layers: 'immersive.waveformLayers',
  lanes: 'immersive.waveformLanes',
};

const ONLINE_ANALYSIS_LABELS: Readonly<Record<OnlineAnalysis, MessageKey>> = {
  hold: 'settings.immersiveOnlineAnalysisHold',
  segments: 'settings.immersiveOnlineAnalysisSegments',
  off: 'settings.immersiveOnlineAnalysisOff',
};

/** 图纸在布局单选里的值；预设用自己的标识 */
const PAPER = 'paper';

/**
 * 布局：图纸与当前朝向能用的预设并排，点中就换。预设场景里换预设走场景动作，带过渡；从图纸换过来时
 * 先写好预设再换场景。描圈的是存档里选的那个，窗口小了暂时退回别的预设时也不改它
 */
export function LayoutChoices() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const actions = useContext(SceneActionsContext);
  // 与预设场景判断朝向的条件一致：宽不小于高算横版
  const orientation = useMediaQuery('(min-aspect-ratio: 1/1)') ? 'landscape' : 'portrait';
  const scene = useAtomValueRawSync(immersiveSceneAtom);
  const preset = presetFor(orientation, useAtomValueRawSync(presetIdAtoms[orientation]));
  const dark = useAtomValueRawSync(colorSchemeAtom) === 'dark';
  return (
    <ChoiceCards
      label={t('settings.immersiveScene')}
      value={scene === 'paper' ? PAPER : preset.id}
      options={[
        {
          value: PAPER,
          label: t('settings.immersiveScenePaper'),
          preview: <SceneThumb scene="paper" dark={dark} />,
        },
        ...PRESETS.filter((entry) => fitsOrientation(entry, orientation)).map((entry) => ({
          value: entry.id,
          label: t(entry.name),
          preview: <entry.Preview />,
        })),
      ]}
      onChange={(value) => {
        if (value === PAPER) {
          chooseImmersiveScene(store, 'paper');
          return;
        }
        if (actions) actions.switchPreset(orientation, value);
        else choosePresetId(store, orientation, value);
        chooseImmersiveScene(store, 'presets');
      }}
    />
  );
}

/** 首层进入「背景」内页的一行，带所选渲染器的名字 */
export function BackdropLink() {
  const t = useAtomValueRawSync(translateAtom);
  const backdrop = useAtomValueRawSync(backdropChoiceAtom);
  return (
    <LinkRow
      label={t('immersive.settings.background')}
      icon={Image20Regular}
      value={t(BACKDROP_LABELS[backdrop])}
      page={EDIT_BACKGROUND}
    />
  );
}

/** 预设场景的背景渲染器：看图选 */
export function BackdropChoices() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const backdrop = useAtomValueRawSync(backdropChoiceAtom);
  return (
    <ChoiceCards
      label={t('settings.immersiveBackground')}
      value={backdrop}
      options={BACKDROP_ORDER.map((value) => ({
        value,
        label: t(BACKDROP_LABELS[value]),
        preview: <BackdropThumb choice={value} />,
      }))}
      onChange={(value) => chooseBackdrop(store, value)}
    />
  );
}

/** 图纸自己的几行：封面底色、背景山脊图，以及进入「波形」内页的一行 */
export function PaperRows() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const wash = useAtomValueRawSync(immersiveWashAtom);
  const terrain = useAtomValueRawSync(immersiveTerrainAtom);
  const waveform = useAtomValueRawSync(waveformModeAtom);
  return (
    <>
      <SelectRow
        label={t('settings.immersiveWash')}
        icon={ColorBackground20Regular}
        value={wash}
        options={WASH_CHOICES.map((value) => ({ value, label: t(WASH_LABELS[value]) }))}
        onChange={(value) => {
          const chosen = WASH_CHOICES.find((choice) => choice === value);
          if (chosen) chooseImmersiveWash(store, chosen);
        }}
      />
      <SwitchRow
        label={t('settings.immersiveTerrain')}
        icon={MountainTrail20Regular}
        checked={terrain}
        onChange={(checked) => chooseImmersiveTerrain(store, checked)}
      />
      <LinkRow
        label={t('immersive.edit.waveform')}
        icon={SoundWaveCircle20Regular}
        value={t(WAVEFORM_LABELS[waveform])}
        page={EDIT_WAVEFORM}
      />
    </>
  );
}

/** 图纸的整轨波形画法与在线曲目的整轨分析；没有在线音乐的来源时只有前者 */
export function WaveformSection() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const waveform = useAtomValueRawSync(waveformModeAtom);
  const analysis = useAtomValueRawSync(onlineAnalysisAtom);
  const sources = useAtomValueRawSync(musicSourcesAtom);
  return (
    <>
      <ChoiceCards
        label={t('immersive.waveformMode')}
        value={waveform}
        options={WAVEFORM_MODES.map((value) => ({
          value,
          label: t(WAVEFORM_LABELS[value]),
          preview: <WaveformThumb mode={value} />,
        }))}
        onChange={(value) => chooseWaveformMode(store, value)}
      />
      {sources && (
        <SettingsSegment own>
          <SelectRow
            label={t('settings.immersiveOnlineAnalysis')}
            value={analysis}
            options={ONLINE_ANALYSIS_CHOICES.map((value) => ({
              value,
              label: t(ONLINE_ANALYSIS_LABELS[value]),
            }))}
            onChange={(value) => {
              const chosen = ONLINE_ANALYSIS_CHOICES.find((choice) => choice === value);
              if (chosen) chooseOnlineAnalysis(store, chosen);
            }}
          />
        </SettingsSegment>
      )}
    </>
  );
}

/** 进视图时全屏 */
export function FullscreenRow() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const fullscreen = useAtomValueRawSync(immersiveHostFullscreenAtom);
  return (
    <SwitchRow
      label={t('settings.immersiveFullscreen')}
      icon={FullScreenMaximize20Regular}
      checked={fullscreen}
      onChange={(checked) => chooseImmersiveHostFullscreen(store, checked)}
    />
  );
}

/** 重画帧率上限与性能小窗 */
export function PerformanceRows() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const fps = useAtomValueRawSync(immersiveFpsCapAtom);
  const overlay = useAtomValueRawSync(perfOverlayEnabledAtom);
  return (
    <>
      <SelectRow
        label={t('settings.immersiveFps')}
        icon={TopSpeed20Regular}
        value={String(fps)}
        options={FPS_CAPS.map((value) => ({
          value: String(value),
          label: value === 0 ? t('settings.immersiveFpsUnlimited') : `${value} fps`,
        }))}
        onChange={(value) => {
          const chosen = FPS_CAPS.find((cap) => String(cap) === value);
          if (chosen !== undefined) chooseImmersiveFpsCap(store, chosen);
        }}
      />
      <SwitchRow
        label={t('settings.immersivePerfOverlay')}
        icon={Gauge20Regular}
        checked={overlay}
        onChange={(checked) => choosePerfOverlay(store, checked)}
      />
    </>
  );
}
