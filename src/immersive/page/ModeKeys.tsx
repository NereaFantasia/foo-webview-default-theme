import { Button, mergeClasses } from '@fluentui/react-components';
import { CommentQuote20Filled, CommentQuote20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { sceneLayoutAtom } from '../scene/sceneActions.ts';
import { useControlSlots, useSceneActions } from '../scene/sceneContext.ts';
import type { SceneMode } from '../scene/sceneState.ts';
import { CoverflowIcon } from './CoverflowIcon.tsx';
import { loadStage, prepareStageModel } from './stageLoader.ts';

interface ModeKeyProps {
  readonly mode: Exclude<SceneMode, 'none'>;
  readonly label: string;
  readonly icon: ReactElement;
  /** 指针移入或得到焦点时叫 */
  readonly onNear?: () => void;
  /** 按下、还没进入模式时叫 */
  readonly onPrepare?: () => void;
}

function ModeKey({ mode, label, icon, onNear, onPrepare }: ModeKeyProps) {
  const actions = useSceneActions();
  const on = useAtomValueRawSync(sceneLayoutAtom).mode === mode;
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  return (
    <NavKeyTray round>
      <Tooltip content={label} relationship="label">
        <Button
          appearance="subtle"
          shape="circular"
          className={mergeClasses(controls.icon, classes.round)}
          icon={icon}
          aria-pressed={on}
          data-coverflow-key={mode === 'coverflow' || undefined}
          data-focus-key={mode === 'focus' || undefined}
          onPointerEnter={onNear}
          onFocus={onNear}
          onPointerDown={(event) => {
            if (!on && event.button === 0) onPrepare?.();
          }}
          onClick={(event) => {
            if (!on && event.detail === 0) onPrepare?.();
            actions.setMode(on ? 'none' : mode);
          }}
        />
      </Tooltip>
    </NavKeyTray>
  );
}

/**
 * 顶栏的模式切换键：Coverflow 与聚焦歌词
 *
 * 挂载至顶栏常驻插槽，在折叠场景下保持可见；点击在该模式与当前预设间切换，两种模式之间可以直接互换
 */
export function ModeKeys() {
  const t = useAtomValueRawSync(translateAtom);
  const focus = useAtomValueRawSync(sceneLayoutAtom).mode === 'focus';
  const slots = useControlSlots();
  const keys = (
    <>
      <ModeKey
        mode="coverflow"
        label={t('immersive.coverflow')}
        icon={<CoverflowIcon />}
        onNear={() => void loadStage()}
        onPrepare={prepareStageModel}
      />
      <ModeKey
        mode="focus"
        label={t('immersive.focus')}
        icon={focus ? <CommentQuote20Filled /> : <CommentQuote20Regular />}
      />
    </>
  );
  if (!slots) return keys;
  return slots.views ? createPortal(keys, slots.views) : null;
}
