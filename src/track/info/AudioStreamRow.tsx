import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ChevronDown16Regular } from '@fluentui/react-icons';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { Track } from 'foo-webview-sdk';
import type { Translate } from '../../i18n/translate.ts';
import {
  AudioStreamMenu,
  audioStreamText,
  useAudioStreams,
} from '../../playback/AudioStreamMenu.tsx';
import styles from './InfoParts.module.css';

const useStyles = makeStyles({
  // 小号键的右内边距让出去，箭头与上下各行的值右端对齐，悬停底色照常
  value: {
    minWidth: '0',
    maxWidth: '100%',
    marginInlineEnd: `calc(-1 * ${tokens.spacingHorizontalS})`,
    fontWeight: tokens.fontWeightRegular,
  },
});

/** 「格式」节里的「音频流」一行：值是生效那一路与总路数，点开切换；少于两路时整行不出 */
export function AudioStreamRow({
  track,
  t,
  locale,
}: {
  readonly track: Track | null;
  readonly t: Translate;
  readonly locale: string;
}) {
  const choice = useAudioStreams(track);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const streams = choice?.entry.streams ?? [];
  const current = streams.find((stream) => stream.index === choice?.entry.selected) ?? streams[0];
  if (!choice || !current) return null;
  return (
    <div className={styles.row}>
      <dt>{t('audioStream.title')}</dt>
      <dd>
        <AudioStreamMenu choice={choice}>
          <Button
            appearance="subtle"
            size="small"
            icon={<ChevronDown16Regular />}
            iconPosition="after"
            className={mergeClasses(controls.plain, classes.value)}
          >
            {t('audioStream.summary', {
              name: audioStreamText(current, t, locale).name,
              count: streams.length,
            })}
          </Button>
        </AudioStreamMenu>
      </dd>
    </div>
  );
}
