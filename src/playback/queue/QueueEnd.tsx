import { Button, Spinner } from '@fluentui/react-components';
import { Live20Regular } from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { useFloatKeyStyles } from '../../theme/keyTray.ts';
import { useCreateStation } from '../../track/useCreateStation.ts';
import { onlineTracksAtom } from '../onlineTracks.ts';
import { trackSeed } from '../radioSeed.ts';
import { QueueAutoplay } from './QueueAutoplay.tsx';
import { queueKey } from './queueServices.ts';
import styles from './QueueList.module.css';

/**
 * 播放到队列的最后一首时，排在它后面的内容：「创建电台」以这一首为种子，接着播放相似歌曲。没有平台能开电台时只有
 * 一行文字。正在播放电台时不出现，后续曲目由电台自己追加。`autoplay` 为假时不出「自动播放」开关
 */
export function QueueEnd({
  track,
  autoplay = true,
}: {
  readonly track: Track | null;
  readonly autoplay?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const source = useAtomValueRawSync(useService(queueKey).deps.source);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const station = useCreateStation(trackSeed(track, online));
  const keys = useFloatKeyStyles();
  const [busy, setBusy] = useState(false);
  if (source?.kind === 'radio') return null;
  return (
    <div className={styles.empty} data-queue-end>
      <span>{t('queue.last')}</span>
      <QueueAutoplay only={!autoplay}>
        {station && (
          <ReasonTooltip reason={station.reason ?? undefined}>
            <Button
              className={keys.key}
              shape="circular"
              icon={busy ? <Spinner size="tiny" /> : <Live20Regular />}
              disabledFocusable={busy || station.reason !== null}
              onClick={() => {
                setBusy(true);
                void station.run().finally(() => setBusy(false));
              }}
            >
              {t('home.createStation')}
            </Button>
          </ReasonTooltip>
        )}
      </QueueAutoplay>
    </div>
  );
}
