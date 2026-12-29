import { Button } from '@fluentui/react-components';
import { MoreHorizontal16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type DragEvent, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { qualityLabel } from '../../playback/musicPlatforms.ts';
import { TierMark } from '../../playback/now-playing/SourceBadge.tsx';
import { onlineKey } from '../../playback/onlineTracks.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import { durationText } from '../../table/cellText.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { PlayingState } from '../../table/TrackTableRow.tsx';
import { CoverPlay } from '../../track/CoverPlayKey.tsx';
import { PlayingMark } from '../../track/PlayingMark.tsx';
import { LinkedAlbum } from '../../track/TrackCredits.tsx';
import { musicTrackLinks } from '../../track/trackLinks.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import {
  TopTrackButton,
  TopTrackEnd,
  TopTrackItem,
  TopTrackList,
  TopTrackText,
} from '../detail/TopTrackList.tsx';
import {
  bestQuality,
  useBlockedTrack,
  Cover,
  OnlineTitleMarks,
} from '../search/online/OnlineItems.tsx';
import styles from './OnlineArtistPage.module.css';

/** 默认露出的行数上限：三栏时 12 首，超出时标题行右侧出「显示全部」 */
const PREVIEW_COUNT = 12;

/**
 * 艺人的热门歌曲：平台给的前 50 首，栏数与行样式同本地艺人页。双击、回车或点封面上的播放键从这一行起播，队列是已取到的全部热门歌曲；
 * 右键或 ⋯ 出单曲的菜单。没有选中、多选与排序；放不了的曲目（无版权又没开补全）变灰、不起播
 */
export function OnlineTopTracks({
  tracks,
  playing,
  paused,
  unblock,
  onPlay,
  onMenu,
  onDragStart,
  onPlayMv,
}: {
  readonly tracks: readonly MusicTrack[];
  /** 正在播的在线曲目的键 */
  readonly playing: string | null;
  readonly paused: boolean;
  readonly unblock: boolean | null;
  onPlay(index: number): void;
  onMenu(track: MusicTrack, at: TablePoint): void;
  onDragStart(track: MusicTrack, event: DragEvent<HTMLElement>): void;
  /** 带 MV 的曲目在曲名后出「播放 MV」键，点了调用它 */
  onPlayMv(track: MusicTrack): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const [expanded, setExpanded] = useState(false);
  if (tracks.length === 0) return null;
  const title = t('artistAlbums.tab.songs');
  const overflow = tracks.length > PREVIEW_COUNT;
  return (
    <section aria-label={title} data-online-artist-songs>
      <div className={styles.head}>
        <h2 className={styles.heading}>{title}</h2>
        {overflow && (
          <Button
            appearance="transparent"
            size="small"
            className={controls.plain}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('artists.showLess') : t('artists.showAll', { count: tracks.length })}
          </Button>
        )}
      </div>
      <TopTrackList count={tracks.length} label={title} expanded={expanded}>
        {tracks.map((track, index) => {
          // 专辑名能跳的可点，行里的单击、双击与按下都由链接自己接住，不触发起播
          const { album } = musicTrackLinks(track);
          const isPlaying = onlineKey(track.ref) === playing;
          return (
            <OnlineTopTrack
              key={track.ref.id}
              track={track}
              sub={album && <LinkedAlbum album={album} tabIndex={-1} />}
              playing={isPlaying ? (paused ? 'paused' : 'active') : 'none'}
              unblock={unblock}
              onPlay={() => onPlay(index)}
              onMenu={(at) => onMenu(track, at)}
              onDragStart={(event) => onDragStart(track, event)}
              onPlayMv={onPlayMv}
            />
          );
        })}
      </TopTrackList>
    </section>
  );
}

/** 一行在线曲目：封面、曲名与副标题。放不了的曲目变灰，不起播 */
export function OnlineTopTrack({
  track,
  sub,
  playing,
  unblock,
  onPlay,
  onMenu,
  onDragStart,
  onPlayMv,
}: {
  readonly track: MusicTrack;
  readonly sub: ReactNode;
  readonly playing: PlayingState;
  readonly unblock: boolean | null;
  onPlay(): void;
  onMenu(at: TablePoint): void;
  onDragStart(event: DragEvent<HTMLElement>): void;
  onPlayMv(track: MusicTrack): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const dimmed = useBlockedTrack(unblock)(track);
  const quality = bestQuality(track);
  const play = () => {
    if (!dimmed) onPlay();
  };
  return (
    <TopTrackItem
      row={
        <TopTrackButton
          dimmed={dimmed}
          playing={playing !== 'none'}
          data-online-top-track={track.ref.id}
          data-press-menu
          title={dimmed ? t('online.blockedHint') : undefined}
          draggable
          onDragStart={onDragStart}
          onDoubleClick={play}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            play();
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu({ x: event.clientX, y: event.clientY });
          }}
        >
          {dimmed ? (
            <Cover src={track.artwork} size={40} />
          ) : (
            <CoverPlay playing={playing} opens={onlineKey(track.ref)} onPlay={play}>
              <Cover src={track.artwork} size={40} />
            </CoverPlay>
          )}
          <TopTrackText
            title={track.title}
            to={musicTrackLinks(track).song?.ref}
            badge={<OnlineTitleMarks track={track} unblock={unblock} onPlayMv={onPlayMv} star />}
            sub={sub}
          />
          <TopTrackEnd>
            {playing !== 'none' && (
              <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />
            )}
            {quality && (
              <TierMark
                platform={track.ref.platform}
                quality={quality}
                label={qualityLabel(t, track.ref.platform, quality)}
                size="small"
              />
            )}
            {track.durationMs !== null && <span>{durationText(track.durationMs / 1000)}</span>}
          </TopTrackEnd>
        </TopTrackButton>
      }
      more={
        <Button
          appearance="subtle"
          size="small"
          className={controls.icon}
          icon={<MoreHorizontal16Regular />}
          aria-label={t('common.more')}
          data-tip={t('common.more')}
          tabIndex={-1}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onMenu({ x: box.left, y: box.bottom });
          }}
        />
      }
    />
  );
}
