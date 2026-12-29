import { Switch } from '@fluentui/react-components';
import { LayoutColumnOneThirdLeft20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import {
  chooseMainFrame,
  FRAME_GUTTERS,
  FRAME_RADII,
  FRAME_SHADOWS,
  MAIN_FRAME_KEY,
  mainFrameAtom,
  resetMainFrame,
  type FrameGutter,
  type FrameRadius,
  type FrameShadow,
} from '../theme/mainFrame.ts';
import { playerBarStyleAtom, playerShellOf } from '../theme/playerBarStyle.ts';
import { RestoreRow } from './RestoreRow.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { LocalSaveNotice } from './SettingsSaveNotice.tsx';
import { SettingsSegmented } from './SettingsSegmented.tsx';

const RADIUS_LABELS: Readonly<Record<FrameRadius, MessageKey>> = {
  none: 'settings.mainFrameRadiusNone',
  small: 'settings.mainFrameRadiusSmall',
  standard: 'settings.mainFrameRadiusStandard',
};

const SHADOW_LABELS: Readonly<Record<FrameShadow, MessageKey>> = {
  none: 'settings.mainFrameShadowNone',
  standard: 'settings.mainFrameShadowStandard',
  deep: 'settings.mainFrameShadowDeep',
};

const GUTTER_LABELS: Readonly<Record<FrameGutter, MessageKey>> = {
  compact: 'settings.mainFrameGutterCompact',
  standard: 'settings.mainFrameGutterStandard',
  roomy: 'settings.mainFrameGutterRoomy',
};

/** 主视图外框的圆角、边线、阴影与留白，改了即时生效。播放栏在主视图里时主视图没有边框，只剩圆角 */
export function MainFrameCard() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const frame = useAtomValueRawSync(mainFrameAtom);
  const { panels } = playerShellOf(useAtomValueRawSync(playerBarStyleAtom), true);
  return (
    <SettingsExpander
      icon={<LayoutColumnOneThirdLeft20Regular />}
      title={t('settings.mainFrame')}
      feedback={<LocalSaveNotice keys={[MAIN_FRAME_KEY]} />}
    >
      <SettingsRow
        title={t('settings.mainFrameRadius')}
        description={t(panels ? 'settings.mainFrameRadiusShared' : 'settings.mainFrameRadiusNote')}
        field
      >
        {() => (
          <SettingsSegmented
            label={t('settings.mainFrameRadius')}
            value={frame.radius}
            options={FRAME_RADII.map((value) => ({ value, label: t(RADIUS_LABELS[value]) }))}
            onChange={(next) => chooseMainFrame(store, 'radius', next)}
          />
        )}
      </SettingsRow>
      {!panels && (
        <>
          <SettingsRow title={t('settings.mainFrameStroke')}>
            {({ labelId }) => (
              <Switch
                checked={frame.stroke}
                aria-labelledby={labelId}
                onChange={(_, data) => chooseMainFrame(store, 'stroke', data.checked)}
              />
            )}
          </SettingsRow>
          <SettingsRow title={t('settings.mainFrameShadow')} field>
            {() => (
              <SettingsSegmented
                label={t('settings.mainFrameShadow')}
                value={frame.shadow}
                options={FRAME_SHADOWS.map((value) => ({ value, label: t(SHADOW_LABELS[value]) }))}
                onChange={(next) => chooseMainFrame(store, 'shadow', next)}
              />
            )}
          </SettingsRow>
          <SettingsRow title={t('settings.mainFrameGutter')} field>
            {() => (
              <SettingsSegmented
                label={t('settings.mainFrameGutter')}
                value={frame.gutter}
                options={FRAME_GUTTERS.map((value) => ({ value, label: t(GUTTER_LABELS[value]) }))}
                onChange={(next) => chooseMainFrame(store, 'gutter', next)}
              />
            )}
          </SettingsRow>
        </>
      )}
      <RestoreRow onRestore={() => resetMainFrame(store)} />
    </SettingsExpander>
  );
}
