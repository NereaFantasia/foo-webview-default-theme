import {
  ArrowRotateClockwise20Regular,
  Eye20Regular,
  FlipHorizontal20Regular,
  Pulse20Regular,
  Timeline20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useMemo } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import {
  STYLES,
  axisAtom,
  contentAtom,
  grooveAtom,
  mirrorAtom,
  setAxis,
  setGroove,
  setMirror,
  setSpin,
  setStyle,
  spinAtom,
  styleAtom,
  type CoverflowStyle,
} from '../jewel-case/arrangement.ts';
import { PAPERS, paperShowAtom, showPaper, type Paper } from '../jewel-case/papers.ts';
import type { PresetEntry } from '../presets/presets.ts';
import { sceneLayoutAtom } from '../scene/sceneActions.ts';
import { useSceneActions } from '../scene/sceneContext.ts';
import { CoverflowThumb } from '../thumbnails/ViewThumbs.tsx';
import { BackdropOptionsReset, BackdropOptionsSection } from './BackdropOptionsSection.tsx';
import { ChoiceCards } from './ChoiceCards.tsx';
import { EditHost } from './EditHost.tsx';
import { EditLayer } from './EditLayer.tsx';
import type { EditPage } from './EditPanel.tsx';
import { EDIT_BACKGROUND, EDIT_COVERFLOW_SHOW } from './editSession.ts';
import { PresetGroupReset, PresetGroupSection, SidebarRows } from './PresetSections.tsx';
import { LinkRow, SettingsSegment, SwitchRow } from './SettingsRows.tsx';
import {
  BackdropChoices,
  BackdropLink,
  FullscreenRow,
  LayoutChoices,
  PerformanceRows,
} from './SettingsSections.tsx';

const STYLE_LABELS = {
  flat: 'immersive.coverflow.style.flat',
  stairs: 'immersive.coverflow.style.stairs',
  shelf: 'immersive.coverflow.style.shelf',
} as const satisfies Record<CoverflowStyle, MessageKey>;

const PAPER_LABELS = {
  cover: 'immersive.jewelCase.cover',
  page: 'immersive.jewelCase.page',
  back: 'immersive.jewelCase.backCover',
} as const satisfies Record<Paper, MessageKey>;

/** 专辑状态的时间轴开关 */
function AxisRow({ home = false }: { readonly home?: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const axis = useAtomValueRawSync(axisAtom);
  return (
    <SwitchRow
      label={t('immersive.coverflow.axis')}
      icon={home ? Timeline20Regular : undefined}
      checked={axis}
      marker="coverflow-axis"
      onChange={(checked) => setAxis(store, checked)}
    />
  );
}

/**
 * Coverflow 自己的几行：随拍律动三种样式共用，左右镜像、光盘旋转与「显示」内页只有 CD 盒样式有。
 * 平面封面在专辑状态只有时间轴一项可显示，直接放开关
 */
function CoverflowRows() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const locale = useAtomValueRawSync(localeAtom).active;
  const boxes = useAtomValueRawSync(styleAtom) !== 'flat';
  const albums = useAtomValueRawSync(contentAtom) === 'albums';
  const mirror = useAtomValueRawSync(mirrorAtom);
  const groove = useAtomValueRawSync(grooveAtom);
  const spin = useAtomValueRawSync(spinAtom);
  const papers = useAtomValueRawSync(paperShowAtom);
  const shown = PAPERS.filter((paper) => papers[paper]).map((paper) => t(PAPER_LABELS[paper]));
  return (
    <>
      {boxes && (
        <SwitchRow
          label={t('immersive.jewelCase.mirror')}
          icon={FlipHorizontal20Regular}
          checked={mirror}
          marker="coverflow-mirror"
          onChange={(checked) => setMirror(store, checked)}
        />
      )}
      <SwitchRow
        label={t('immersive.coverflow.groove')}
        icon={Pulse20Regular}
        checked={groove}
        marker="coverflow-groove"
        onChange={(checked) => setGroove(store, checked)}
      />
      {boxes && (
        <SwitchRow
          label={t('immersive.jewelCase.spin')}
          icon={ArrowRotateClockwise20Regular}
          checked={spin}
          marker="coverflow-spin"
          onChange={(checked) => setSpin(store, checked)}
        />
      )}
      {boxes && (
        <LinkRow
          label={t('immersive.jewelCase.show')}
          icon={Eye20Regular}
          value={new Intl.ListFormat(locale, { type: 'conjunction', style: 'narrow' }).format(
            shown,
          )}
          page={EDIT_COVERFLOW_SHOW}
        />
      )}
      {!boxes && albums && <AxisRow home />}
    </>
  );
}

/** 「显示」内页：专辑状态的时间轴，CD 盒里的三张纸各自显示与否 */
function CoverflowShowSection() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const albums = useAtomValueRawSync(contentAtom) === 'albums';
  const papers = useAtomValueRawSync(paperShowAtom);
  return (
    <>
      {albums && (
        <SettingsSegment own>
          <AxisRow />
        </SettingsSegment>
      )}
      <SettingsSegment own>
        {PAPERS.map((paper) => (
          <SwitchRow
            key={paper}
            label={t(PAPER_LABELS[paper])}
            checked={papers[paper]}
            marker={`jewel-paper-${paper}`}
            onChange={(checked) => showPaper(store, paper, checked)}
          />
        ))}
      </SettingsSegment>
    </>
  );
}

const BACKGROUND_PAGE: EditPage = {
  id: EDIT_BACKGROUND,
  label: 'immersive.settings.background',
  content: (
    <>
      <BackdropChoices />
      <BackdropOptionsSection />
    </>
  ),
  reset: <BackdropOptionsReset />,
};

const SHOW_PAGE: EditPage = {
  id: EDIT_COVERFLOW_SHOW,
  label: 'immersive.jewelCase.show',
  content: <CoverflowShowSection />,
};

/** Coverflow 的首层：三种样式、它自己的几行，以及共用的背景、全屏与性能 */
function CoverflowHome() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const style = useAtomValueRawSync(styleAtom);
  return (
    <>
      <ChoiceCards
        label={t('immersive.coverflow.style')}
        value={style}
        options={STYLES.map((value) => ({
          value,
          label: t(STYLE_LABELS[value]),
          preview: <CoverflowThumb style={value} />,
        }))}
        onChange={(value) => setStyle(store, value)}
      />
      <SettingsSegment own>
        <CoverflowRows />
      </SettingsSegment>
      <SettingsSegment title={t('immersive.group.general')}>
        <BackdropLink />
      </SettingsSegment>
      <SettingsSegment>
        <FullscreenRow />
      </SettingsSegment>
      <SettingsSegment>
        <PerformanceRows />
      </SettingsSegment>
    </>
  );
}

/** 预设的首层：布局、当前预设的各组（一组一个内页），以及共用的几段 */
function PresetHome({ preset }: { readonly preset: PresetEntry }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <LayoutChoices />
      {preset.panel.length > 0 && (
        <SettingsSegment own>
          {preset.panel.map((group) => (
            <LinkRow
              key={group.title}
              label={t(group.title)}
              icon={group.icon}
              page={group.title}
            />
          ))}
        </SettingsSegment>
      )}
      <SettingsSegment title={t('immersive.group.general')}>
        <BackdropLink />
      </SettingsSegment>
      <SettingsSegment>
        <FullscreenRow />
        <SidebarRows />
      </SettingsSegment>
      <SettingsSegment>
        <PerformanceRows />
      </SettingsSegment>
    </>
  );
}

/** 预设的内页：声明的各组（`PresetEntry.panel`）与背景；换预设后跟着变 */
function presetPages(preset: PresetEntry): readonly EditPage[] {
  return [
    ...preset.panel.map((group): EditPage => ({
      id: group.title,
      label: group.title,
      target: group.target,
      content: <PresetGroupSection entry={preset} group={group} />,
      reset: <PresetGroupReset entry={preset} group={group} />,
    })),
    BACKGROUND_PAGE,
  ];
}

const COVERFLOW_PAGES: readonly EditPage[] = [SHOW_PAGE, BACKGROUND_PAGE];

/**
 * 预设场景的设置编辑：歌词视图与 Coverflow 各有一套首层与内页，进编辑时在哪个就用哪套
 *
 * 放在预设场景里，因为布局单选、能拖的线要用场景上下文。画面上那一层（拦截、描框、线）在 `EditLayer`，只给歌词视图：
 * Coverflow 没有可描的元素，编辑时舞台照常接指针，好翻面、展开盒子看「显示」的效果
 */
export function PresetsEdit({
  preset,
  centered,
}: {
  readonly preset: PresetEntry;
  /** 版式此刻是不是居中（侧栏收起）：能拖的线按它算位置 */
  readonly centered: boolean;
}) {
  const actions = useSceneActions();
  const coverflow = useAtomValueRawSync(sceneLayoutAtom).mode === 'coverflow';
  const boxes = useAtomValueRawSync(styleAtom) !== 'flat';
  const pages = useMemo(() => presetPages(preset), [preset]);
  if (coverflow) {
    return (
      <EditHost
        home={<CoverflowHome />}
        pages={boxes ? COVERFLOW_PAGES : [BACKGROUND_PAGE]}
        switchPreset={actions.switchPreset}
      />
    );
  }
  return (
    <EditHost
      home={<PresetHome preset={preset} />}
      pages={pages}
      switchPreset={actions.switchPreset}
      layer={(props) => <EditLayer {...props} preset={preset} centered={centered} />}
    />
  );
}
