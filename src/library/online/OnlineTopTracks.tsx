import { Button } from '@fluentui/react-components';
import { MoreHorizontal16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type DragEvent, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { RankedTrack } from '../../playback/elsewhere.ts';
import { platformName, qualityLabel } from '../../playback/musicPlatforms.ts';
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
  previewRows,
  TopTrackButton,
  TopTrackEnd,
  TopTrackItem,
  TopTrackList,
  TopTrackText,
} from '../detail/TopTrackList.tsx';
import {
  bestQuality,
  blockedReason,
  useBlockedTrack,
  Cover,
  OnlineTitleMarks,
} from '../search/online/OnlineItems.tsx';
import { ElsewhereMark } from '../search/online/ElsewhereMark.tsx';
import { useElsewhere } from '../search/online/useElsewhere.ts';
import styles from './OnlineArtistPage.module.css';

/** 默认最多露出自己的 12 首（三栏时），补进来的不占名额；还有没露出的行时，标题行右侧出「显示全部」 */
const PREVIEW_COUNT = 12;
const NO_ADDED: readonly RankedTrack[] = [];

/**
 * 艺人的热门歌曲：平台给的前 50 首，栏数与行样式同本地艺人页。双击、回车或点封面上的播放键从这一行起播，队列是已取到的全部热门歌曲；
 * 右键或 ⋯ 出单曲的菜单。没有选中、多选与排序；放不了的曲目（无版权又没开补全）变灰、不起播
 */
export function OnlineTopTracks({
  tracks,
  added = NO_ADDED,
  playing,
  paused,
  unblock,
  onPlay,
  onMenu,
  onDragStart,
  onPlayMv,
}: {
  readonly tracks: readonly MusicTrack[];
  /** 这个平台没有、别的平台有的歌，在那边排第几名就插到第几位；不计入总数，也不进起播的队列 */
  readonly added?: readonly RankedTrack[];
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
  const rows: { readonly track: MusicTrack; readonly index: number }[] = tracks.map(
    (track, index) => ({ track, index }),
  );
  for (const { track, rank } of [...added].sort((a, b) => a.rank - b.rank))
    rows.splice(rank, 0, { track, index: -1 });
  const addedAt = new Set(rows.flatMap((row, at) => (row.index < 0 ? [at] : [])));
  const overflow = rows.length > previewRows(rows.length, addedAt, PREVIEW_COUNT);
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
      <TopTrackList count={rows.length} added={addedAt} label={title} expanded={expanded}>
        {rows.map(({ track, index }) => {
          // 专辑名能跳的可点，行里的单击、双击与按下都由链接自己接住，不触发起播
          const { album } = musicTrackLinks(track);
          const isPlaying = onlineKey(track.ref) === playing;
          return (
            <OnlineTopTrack
              key={onlineKey(track.ref)}
              foreign={index < 0}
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

/**
 * 一行在线曲目：封面、曲名与副标题。无法播放的变灰，不起播；别的平台有这首时标出平台，单击打开那里，
 * 封面上的播放键直接放那边的版本。`foreign` 的行本身就来自别的平台
 */
export function OnlineTopTrack({
  track,
  foreign = false,
  sub,
  playing,
  unblock,
  onPlay,
  onMenu,
  onDragStart,
  onPlayMv,
}: {
  readonly track: MusicTrack;
  readonly foreign?: boolean;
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
  const blocked = useBlockedTrack(unblock)(track);
  const elsewhere = useElsewhere(track, { blocked, foreign });
  const dimmed = blocked || foreign;
  const quality = bestQuality(track);
  const play = () => {
    if (!dimmed) onPlay();
  };
  return (
    <TopTrackItem
      added={foreign}
      row={
        <TopTrackButton
          dimmed={dimmed}
          reachable={elsewhere !== null}
          playing={playing !== 'none'}
          data-online-top-track={track.ref.id}
          data-press-menu
          title={
            elsewhere
              ? t('online.openOn', { platform: platformName(t, elsewhere.track.ref.platform) })
              : dimmed
                ? blockedReason(t, track)
                : undefined
          }
          draggable
          onDragStart={onDragStart}
          onClick={(event) => {
            // 键盘的回车由下面的按键处理接手
            if (event.detail > 0) elsewhere?.open();
          }}
          onDoubleClick={play}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (elsewhere) elsewhere.open();
            else play();
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu({ x: event.clientX, y: event.clientY });
          }}
        >
          {dimmed && !elsewhere ? (
            <Cover src={track.artwork} size={40} />
          ) : (
            <CoverPlay
              playing={playing}
              opens={onlineKey((elsewhere?.track ?? track).ref)}
              onPlay={elsewhere ? elsewhere.play : play}
            >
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
            {elsewhere ? (
              <ElsewhereMark platform={elsewhere.track.ref.platform} />
            ) : (
              quality && (
                <TierMark
                  platform={track.ref.platform}
                  quality={quality}
                  label={qualityLabel(t, track.ref.platform, quality)}
                  size="small"
                />
              )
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
