import { ToggleButton, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { LargePlayerKeysContext, usePlayerKeyStyles } from '../theme/playerKeyStyles.ts';
import { Video20Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { historyAtom } from '../nav/navHistory.ts';
import { VideoContext, type VideoBindings } from './videoContext.ts';
import styles from './VideoEntry.module.css';

function Entry({ bindings }: { readonly bindings: VideoBindings }) {
  const state = useAtomValueRawSync(bindings.service.state);
  const current = useAtomValueRawSync(historyAtom).place.id === 'video';
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const large = useContext(LargePlayerKeysContext);
  const keys = usePlayerKeyStyles();
  if (!state.track && !state.online && state.status !== 'container') return null;
  return (
    <Tooltip content={t('place.video')} relationship="label">
      <ToggleButton
        appearance="subtle"
        className={mergeClasses(styles.entry, large && keys.large, viewControls.icon)}
        icon={<Video20Filled />}
        aria-label={t('place.video')}
        checked={current}
        onClick={current ? bindings.close : bindings.open}
        data-video-entry
      />
    </Tooltip>
  );
}

export function VideoEntry() {
  const bindings = useContext(VideoContext);
  return bindings ? <Entry bindings={bindings} /> : null;
}
