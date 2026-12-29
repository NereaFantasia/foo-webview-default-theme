import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { createPortal } from 'react-dom';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { sceneLayoutAtom } from '../scene/sceneActions.ts';
import { useControlSlots, useSceneActions } from '../scene/sceneContext.ts';
import { CoverflowIcon } from './CoverflowIcon.tsx';
import { loadStage, prepareStageModel } from './stageLoader.ts';

/**
 * 顶栏 Coverflow 模式切换控制键
 *
 * 挂载至顶栏常驻插槽，在折叠场景下保持可见；点击在封面流模式与当前预设视图间切换
 */
export function CoverflowKey() {
  const t = useAtomValueRawSync(translateAtom);
  const actions = useSceneActions();
  const on = useAtomValueRawSync(sceneLayoutAtom).mode === 'coverflow';
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  const slots = useControlSlots();
  const label = t('immersive.coverflow');
  const key = (
    <NavKeyTray round>
      <Tooltip content={label} relationship="label">
        <Button
          appearance="subtle"
          shape="circular"
          className={mergeClasses(controls.icon, classes.round)}
          icon={<CoverflowIcon />}
          aria-pressed={on}
          data-coverflow-key
          onPointerEnter={() => void loadStage()}
          onFocus={() => void loadStage()}
          onPointerDown={(event) => {
            if (!on && event.button === 0) prepareStageModel();
          }}
          onClick={(event) => {
            if (!on && event.detail === 0) prepareStageModel();
            actions.setMode(on ? 'none' : 'coverflow');
          }}
        />
      </Tooltip>
    </NavKeyTray>
  );
  if (!slots) return key;
  return slots.views ? createPortal(key, slots.views) : null;
}
