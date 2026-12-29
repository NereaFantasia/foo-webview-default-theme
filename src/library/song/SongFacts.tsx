import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { Translate } from '../../i18n/translate.ts';
import { useExternalLinks } from '../../kit/external-link/ExternalLinkProvider.tsx';
import { ReadableText } from '../../kit/external-link/ReadableText.tsx';
import { useService } from '../../kit/useService.ts';
import { InfoCopyContext } from '../../track/info/InfoCopy.tsx';
import {
  InfoAction,
  InfoFigures,
  InfoSection,
  type InfoFigure,
} from '../../track/info/InfoParts.tsx';
import { listeningFacts } from '../../track/info/listening.ts';
import { findInfoTag, type InfoTag, type TrackInfoState } from '../../track/info/trackInfoModel.ts';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { ratingsKey } from '../../track/trackRatings.ts';
import styles from './SongFacts.module.css';

/** 「收听记录」：评分（单击星形即写入）、播放次数与两个日期 */
export function SongListening({
  state,
  t,
  locale,
  track,
}: {
  readonly state: TrackInfoState;
  readonly t: Translate;
  readonly locale: string;
  readonly track: LibraryTrack;
}) {
  const ratings = useService(ratingsKey);
  const facts = listeningFacts(state, locale);
  const items: InfoFigure[] = [];
  if (ratings.canRate(track))
    items.push({
      label: t('trackInfo.rating'),
      value: <NowPlayingRating size="large" track={track} />,
    });
  for (const [label, value] of [
    [t('trackInfo.plays'), facts?.plays],
    [t('trackInfo.lastPlayed'), facts?.lastPlayed],
    [t('trackInfo.added'), facts?.added],
  ] as const)
    if (value) items.push({ label, value });
  return items.length ? (
    <InfoSection title={t('trackInfo.listening')} name="listening">
      <div className={styles.listening}>
        <InfoFigures items={items} columns={4} />
      </div>
    </InfoSection>
  ) : null;
}

/** 标签里的注释，网址可以点 */
export function SongComment({ tags }: { readonly tags: readonly InfoTag[] }) {
  const t = useAtomValueRawSync(translateAtom);
  const external = useExternalLinks();
  const copy = useContext(InfoCopyContext);
  const text = findInfoTag(tags, ['COMMENT', 'DESCRIPTION']).join('\n').trim();
  return text ? (
    <InfoSection
      title={t('trackInfo.comment')}
      name="comment"
      action={copy && <InfoAction onClick={() => copy(text)}>{t('trackInfo.copy')}</InfoAction>}
    >
      <div className={styles.comment}>
        <ReadableText text={text} onOpen={external.open} />
      </div>
    </InfoSection>
  ) : null;
}
