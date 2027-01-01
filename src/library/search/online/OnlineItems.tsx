import { Tooltip } from '../../../kit/Tooltip.tsx';
import {
  ArrowDown16Regular,
  ArrowUp16Regular,
  MoreHorizontal16Regular,
  Person48Regular,
  PuzzlePiece16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useCallback, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import type { MessageKey } from '../../../i18n/en.ts';
import type { Translate } from '../../../i18n/translate.ts';
import { FadeImage } from '../../../kit/FadeImage.tsx';
import { SlantTag } from '../../../kit/SlantTag.tsx';
import { AlbumIcon48 } from '../../../kit/albumIcons.ts';
import { useService } from '../../../kit/useService.ts';
import { ObjectLink } from '../../../nav/ObjectLink.tsx';
import { platformName, qualityLabel } from '../../../playback/musicPlatforms.ts';
import { TierMark } from '../../../playback/now-playing/SourceBadge.tsx';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import { durationText } from '../../../table/cellText.ts';
import {
  MUSIC_QUALITIES,
  type MusicAlbum,
  type MusicArtist,
  type MusicPlatform,
  type MusicQuality,
  type MusicTrack,
} from '../../../server/musicObjects.ts';
import { statusSource } from '../../../server/musicProtocol.ts';
import { CoverPlay } from '../../../track/CoverPlayKey.tsx';
import {
  DownloadedMark,
  ExplicitMark,
  FavoriteStarMark,
  InstrumentalMark,
  Marked,
  MvKey,
  TitleMarks,
} from '../../../track/TitleMarks.tsx';
import { PlayingMark } from '../../../track/PlayingMark.tsx';
import { LinkedAlbum, LinkedArtists } from '../../../track/TrackCredits.tsx';
import { TrackSubtitle, useSubtitle } from '../../../track/Subtitle.tsx';
import { TrackMetadata } from '../../../track/TrackMetadata.tsx';
import { downloadedPathsAtom } from '../../../track/download/service.ts';
import { sourceMark } from '../../../track/download/tags.ts';
import { musicTrackLinks } from '../../../track/trackLinks.ts';
import { onlineCoverUrl, onlineKey } from '../../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../../playback/playback.ts';
import { playingAudibleAtom } from '../../../playback/playingTrack.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import type { SearchListItemProps } from '../SearchResultList.tsx';
import { FavoriteCell } from './FavoriteCell.tsx';
import { useOnlineDrag } from './useOnlineDrag.ts';
import { PlatformMark } from '../../../playback/PlatformMark.tsx';
import {
  ONLINE_COLUMN_LABELS,
  ONLINE_TRACK_LAYOUTS,
  type OnlineColumn,
  type OnlineTrackLayout,
  type OnlineTrackSort,
} from './onlineColumns.ts';
import styles from './OnlineItems.module.css';
import type { FavoritePlace } from '../../../playback/accountFavorites.ts';
import { ElsewhereMark } from './ElsewhereMark.tsx';
import { useElsewhere, type Elsewhere } from './useElsewhere.ts';
import { FACT_GAP } from '../../../kit/factGap.ts';

/** 在线曲目、专辑的方形封面，没有封面或加载失败画占位 */
export function Cover({
  src,
  size,
  width = size,
  round = false,
}: {
  readonly src: string | null;
  readonly size: number;
  /** 宽度，缺省与高度相同；视频画面按 16:9 给 */
  readonly width?: number;
  readonly round?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const Placeholder = round ? Person48Regular : AlbumIcon48;
  return (
    <span
      className={styles.cover}
      data-round={round || undefined}
      style={{ width, height: size }}
      aria-hidden
    >
      {src && failed !== src ? (
        <FadeImage
          className={styles.image}
          src={onlineCoverUrl(src, size * (globalThis.devicePixelRatio || 1))}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(src)}
        />
      ) : (
        <Placeholder className={styles.placeholder} />
      )}
    </span>
  );
}

/** 曲目提供的档位里，当前账号能取到的最高一档；上游没列档位时为 null */
export function bestQuality(track: MusicTrack): MusicQuality | null {
  const cap = track.playable ? MUSIC_QUALITIES.indexOf(track.playable) : MUSIC_QUALITIES.length;
  return (
    MUSIC_QUALITIES.slice(0, cap + 1)
      .reverse()
      .find((quality) => track.qualities.includes(quality)) ?? null
  );
}

const ACCESS_LABELS = {
  vip: 'online.vip',
  purchase: 'online.purchase',
} as const satisfies Partial<Record<NonNullable<MusicTrack['access']>, MessageKey>>;

/** VIP 或付费的字样。QQ 与酷狗只报账号是不是会员，会员账号的 VIP 曲目不标 */
function AccessTag({
  platform,
  access,
}: {
  readonly platform: MusicPlatform;
  readonly access: keyof typeof ACCESS_LABELS;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  const member =
    read.status === 'ready' && statusSource(read.music, platform)?.account?.vip === true;
  if (access === 'vip' && member) return null;
  return <SlantTag size="small">{t(ACCESS_LABELS[access])}</SlantTag>;
}

export const artistNames = (track: Pick<MusicTrack, 'artists'>) =>
  track.artists.map((artist) => artist.name).join(', ');

/** 第三方补全只在这个平台上起作用 */
const UNBLOCKED_PLATFORM: MusicPlatform = 'wy';

/** 「用第三方来源补全无法播放的曲目」开着没有；还没读到时为 null */
export function useUnblock(): boolean | null {
  const status = useService(musicStatusKey);
  const read = useAtomValueRawSync(status.state);
  return read.status === 'ready' ? read.music.unblock : null;
}

/**
 * 答一首曲目是否无法播放：平台标为无版权，又不能补全。行变淡，双击与回车不起播。
 * 已下载的放本地文件，不算。网易云的补全开没开还没读到时不拦，打不开时另行提示原因
 */
export function useBlockedTrack(unblock: boolean | null) {
  const saved = useAtomValueRawSync(downloadedPathsAtom);
  return useCallback(
    (track: Pick<MusicTrack, 'access' | 'ref'>) =>
      track.access === 'unavailable' &&
      (track.ref.platform !== UNBLOCKED_PLATFORM || unblock === false) &&
      !saved.has(sourceMark(track.ref)),
    [unblock, saved],
  );
}

/** 无法播放的曲目在悬停提示里写的原因 */
export function blockedReason(t: Translate, { ref }: Pick<MusicTrack, 'ref'>): string {
  return ref.platform === UNBLOCKED_PLATFORM
    ? t('online.blockedHint')
    : t('online.blockedOn', { platform: platformName(t, ref.platform) });
}

/** 平台列：来源包给了 LOGO 时画 LOGO，没给时画地球；悬停出平台名 */
function PlatformCell({ platform }: { readonly platform: MusicPlatform }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  const logo =
    read.status === 'ready' ? (statusSource(read.music, platform)?.brand?.logo ?? null) : null;
  const name = platformName(t, platform);
  return (
    <Tooltip content={name} relationship="label">
      <span
        className={styles.platform}
        role="img"
        aria-label={name}
        data-online-platform={platform}
      >
        <PlatformMark logo={logo} />
      </span>
    </Tooltip>
  );
}

const COLUMN_CLASSES: Partial<Record<OnlineColumn, string>> = {
  number: styles.number,
  album: styles.album,
  added: styles.added,
  quality: styles.quality,
  duration: styles.duration,
};
const COLUMN_LABELS: Partial<Record<OnlineColumn, MessageKey>> = ONLINE_COLUMN_LABELS;

/**
 * 曲目表的列头，列宽与 `OnlineTrackRow` 同一套网格。给了 `onSort` 时有字的列头是按钮，点了按这一列排，
 * 正在按它排的列头带方向箭头；序号列写 #，读屏念 `orderLabel`
 */
export function OnlineTrackHeader({
  layout = 'search',
  sort = null,
  orderLabel = '',
  onSort,
}: {
  readonly layout?: OnlineTrackLayout;
  readonly sort?: OnlineTrackSort | null;
  readonly orderLabel?: string;
  onSort?(column: OnlineColumn): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const Arrow = sort?.descending ? ArrowDown16Regular : ArrowUp16Regular;
  return (
    <div className={styles.header} data-layout={layout} aria-hidden={onSort ? undefined : true}>
      {ONLINE_TRACK_LAYOUTS[layout].map((column) => {
        const key = COLUMN_LABELS[column];
        const ordered = column === 'number' || (column === 'added' && orderLabel !== '');
        const label = ordered ? orderLabel : key ? t(key) : '';
        const text = column === 'number' ? '#' : label;
        const className = COLUMN_CLASSES[column] ?? '';
        if (!text) return <span key={column} />;
        if (!onSort)
          return (
            <span key={column} className={className}>
              {text}
            </span>
          );
        return (
          <button
            key={column}
            type="button"
            className={`${styles.sortable} ${className}`}
            aria-label={label}
            data-online-sort={column}
            data-active={sort?.column === column || undefined}
            onClick={() => onSort(column)}
          >
            {text}
            {sort?.column === column && <Arrow className={styles.arrow} />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 一行在线曲目的外壳：选中、焦点、起播、右键、拖起与悬停底色，内容由调用方画。
 * 无法播放的行带 `data-dimmed`；`elsewhere` 有值时另带 `data-reachable`，单击打开别的平台上的那份
 */
export function OnlineRowShell({
  track,
  unblock,
  id,
  selected,
  focused,
  position,
  total,
  onActivate,
  onSelect,
  onMenu,
  lift,
  className,
  layout,
  playing = false,
  elsewhere = null,
  children,
}: SearchListItemProps<MusicTrack> & {
  readonly track: MusicTrack;
  readonly elsewhere?: Elsewhere | null;
  readonly unblock: boolean | null;
  readonly className?: string | undefined;
  readonly layout?: OnlineTrackLayout;
  readonly playing?: boolean;
  readonly children: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const drag = useOnlineDrag();
  const dimmed = useBlockedTrack(unblock)(track);
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={total}
      className={className ? `${styles.row} ${className}` : styles.row}
      data-layout={layout}
      data-online-track={track.ref.id}
      data-play-row
      data-press-menu
      data-selected={selected || undefined}
      data-focused={focused || undefined}
      data-playing={playing || undefined}
      data-dimmed={dimmed || undefined}
      data-reachable={elsewhere ? '' : undefined}
      data-tip={[
        track.title,
        artistNames(track),
        track.album?.title,
        elsewhere
          ? t('online.openOn', { platform: platformName(t, elsewhere.track.ref.platform) })
          : dimmed && blockedReason(t, track),
      ]
        .filter(Boolean)
        .join('\n')}
      draggable
      onDragStart={(event) => drag.tracks(event, lift(track), track)}
      onClick={(event) => {
        const modifiers = { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey };
        if (elsewhere && !modifiers.ctrl && !modifiers.shift) elsewhere.open();
        else if (event.detail < 2) onSelect(track, modifiers);
      }}
      onDoubleClick={(event) => {
        if (!elsewhere && !event.ctrlKey && !event.metaKey && !event.shiftKey)
          onActivate(track, true);
      }}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        onMenu(track, { x: event.clientX, y: event.clientY });
      }}
    >
      {children}
    </div>
  );
}

/**
 * 曲名后面的标记：儿童不宜，已下载，当前账号放不了的会员曲与付费曲的字样，补全图标，以及「播放 MV」键。
 * `playable` 有值或已下载就是放得了，不标；无版权的行整行变淡，不另写字
 */
export function OnlineTitleMarks({
  track,
  unblock,
  onPlayMv,
  star = false,
  instrumental = false,
}: {
  readonly track: MusicTrack;
  readonly unblock: boolean | null;
  readonly onPlayMv?: ((track: MusicTrack) => void) | undefined;
  /** 这一行没有收藏列时，喜爱的星跟在曲名后 */
  readonly star?: boolean;
  /** 纯音乐的曲目标出来 */
  readonly instrumental?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { access } = track;
  const saved = useAtomValueRawSync(downloadedPathsAtom).has(sourceMark(track.ref));
  const unblocked =
    !saved &&
    access === 'unavailable' &&
    unblock === true &&
    track.ref.platform === UNBLOCKED_PLATFORM;
  return (
    <TitleMarks>
      {track.explicit && <ExplicitMark />}
      {instrumental && track.instrumental && <InstrumentalMark />}
      {star && <FavoriteStarMark kind="track" target={track.ref} />}
      <DownloadedMark track={track.ref} />
      {!saved && !track.playable && (access === 'vip' || access === 'purchase') && (
        <AccessTag platform={track.ref.platform} access={access} />
      )}
      {unblocked && (
        <Tooltip content={t('online.unblockedHint')} relationship="description">
          <span
            className={styles.unblocked}
            role="img"
            aria-label={t('online.unblockedLabel')}
            data-online-unblocked
          >
            <PuzzlePiece16Regular />
          </span>
        </Tooltip>
      )}
      {track.mv && onPlayMv && <MvKey onPlay={() => onPlayMv(track)} />}
    </TitleMarks>
  );
}

/** 曲名后面的灰字：平台标为翻唱的曲目写原唱，不知道原唱是谁时只写翻唱。曲名或说明里已经写明的不重复 */
function CoverOfText({ track }: { readonly track: MusicTrack }) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const subtitle = useSubtitle(track.subtitle);
  if (!track.coverOf) return null;
  const { artists } = track.coverOf;
  const written = `${track.title}\n${subtitle ?? ''}`.toLowerCase();
  const text = artists.length
    ? t('online.coverOf', { artists: new Intl.ListFormat(locale).format(artists) })
    : t('online.cover');
  if ((artists.length ? artists : [text]).some((word) => written.includes(word.toLowerCase())))
    return null;
  return (
    <span className={styles.coverOf} data-online-cover-of>
      {text}
    </span>
  );
}

/** 行尾的「更多」键：停在行上、选中或键盘停在这一行时露出，在键下方开菜单 */
function RowMore({ onMenu }: { onMenu(at: TablePoint): void }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <button
      type="button"
      tabIndex={-1}
      className={styles.more}
      aria-label={t('common.more')}
      data-tip={t('common.more')}
      data-online-row-more
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        onMenu({ x: box.left, y: box.bottom });
      }}
    >
      <MoreHorizontal16Regular />
    </button>
  );
}

export interface OnlineTrackRowProps extends SearchListItemProps<MusicTrack> {
  readonly track: MusicTrack;
  /** 正在播的就是这一首 */
  readonly playing: boolean;
  /** 补全开着没有，见 `useUnblock`：关着时无版权的行变淡，开着时它的标记换成补全图标 */
  readonly unblock: boolean | null;
  readonly layout?: OnlineTrackLayout;
  /** 序号格里的字；正在播的那一行改画正在播放的记号 */
  readonly number?: string;
  /** 正在播的这一首暂停着：记号静止 */
  readonly paused?: boolean;
  /** 收藏时间（毫秒），只有收藏页的版式用 */
  readonly added?: number;
  /** 收藏页用：收藏键固定管这一处，并且常显，没收藏的也画空心 */
  readonly favoritePlace?: FavoritePlace;
  /** 带 MV 的曲目在曲名后出「播放 MV」键，点了调用它；不给时不出 */
  readonly onPlayMv?: (track: MusicTrack) => void;
  /** 这一首来自别的平台，在这里置灰并标出平台 */
  readonly foreign?: boolean;
}

export const OnlineTrackRow = memo(function OnlineTrackRow({
  track,
  playing,
  unblock,
  layout = 'search',
  number = '',
  paused = false,
  added,
  favoritePlace,
  onPlayMv,
  foreign = false,
  ...item
}: OnlineTrackRowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const blocked = useBlockedTrack(unblock)(track);
  const elsewhere = useElsewhere(track, { blocked, foreign });
  const quality = bestQuality(track);
  const links = useMemo(() => musicTrackLinks(track, layout === 'library'), [track, layout]);
  return (
    <OnlineRowShell
      {...item}
      track={track}
      unblock={unblock}
      elsewhere={elsewhere}
      className={styles.columns}
      layout={layout}
      playing={playing}
    >
      {ONLINE_TRACK_LAYOUTS[layout].map((column) => {
        switch (column) {
          case 'number':
            return (
              <span key={column} className={styles.number}>
                {playing ? <PlayingMark active={!paused} label={t('table.nowPlaying')} /> : number}
              </span>
            );
          case 'cover': {
            const cover = <Cover key={column} src={track.artwork} size={32} />;
            if (blocked && !elsewhere) return cover;
            return (
              <CoverPlay
                key={column}
                playing={playing ? (paused ? 'paused' : 'active') : 'none'}
                opens={onlineKey((elsewhere?.track ?? track).ref)}
                onPlay={() => (elsewhere ? elsewhere.play() : item.onActivate(track, true))}
              >
                {cover}
              </CoverPlay>
            );
          }
          case 'title':
            return (
              <span key={column} className={styles.title}>
                <span className={styles.text}>
                  <ObjectLink to={links.song?.ref ?? null} tabIndex={-1}>
                    {track.title}
                  </ObjectLink>
                </span>
                {layout === 'search' && <CoverOfText track={track} />}
                <OnlineTitleMarks track={track} unblock={unblock} onPlayMv={onPlayMv} />
                <TrackSubtitle track={track} />
              </span>
            );
          case 'artist':
            return (
              <LinkedArtists
                key={column}
                artists={links.artists}
                className={styles.text}
                tabIndex={-1}
              />
            );
          case 'album':
            return links.album ? (
              <LinkedAlbum
                key={column}
                album={links.album}
                className={`${styles.text} ${styles.album}`}
                tabIndex={-1}
              />
            ) : (
              <span key={column} className={`${styles.text} ${styles.album}`}>
                —
              </span>
            );
          case 'quality':
            return (
              <span key={column} className={styles.quality}>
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
              </span>
            );
          case 'added':
            return (
              <span key={column} className={styles.added}>
                {added === undefined
                  ? ''
                  : new Date(added).toLocaleDateString(locale, { dateStyle: 'medium' })}
              </span>
            );
          case 'platform':
            return <PlatformCell key={column} platform={track.ref.platform} />;
          case 'favorite':
            return <FavoriteCell key={column} track={track} place={favoritePlace} />;
          case 'duration':
            return (
              <span key={column} className={styles.duration}>
                {track.durationMs === null ? '' : durationText(track.durationMs / 1000)}
              </span>
            );
          case 'menu':
            return <RowMore key={column} onMenu={(at) => item.onMenu(track, at)} />;
        }
      })}
    </OnlineRowShell>
  );
});

/** 概览里的一首在线曲目：左图 40，两行字，右边是时长；曲名、艺人与专辑各自可点 */
export const OnlineCompactRow = memo(function OnlineCompactRow({
  track,
  playing,
  unblock,
  paused = false,
  onPlayMv,
  foreign = false,
  ...item
}: Omit<OnlineTrackRowProps, 'layout' | 'number' | 'added' | 'favoritePlace'>) {
  const t = useAtomValueRawSync(translateAtom);
  const links = useMemo(() => musicTrackLinks(track), [track]);
  const blocked = useBlockedTrack(unblock)(track);
  const elsewhere = useElsewhere(track, { blocked, foreign });
  const cover = <Cover src={track.artwork} size={40} />;
  return (
    <OnlineRowShell
      {...item}
      track={track}
      unblock={unblock}
      elsewhere={elsewhere}
      className={styles.compact}
      playing={playing}
    >
      {blocked && !elsewhere ? (
        cover
      ) : (
        <CoverPlay
          playing={playing ? (paused ? 'paused' : 'active') : 'none'}
          opens={onlineKey((elsewhere?.track ?? track).ref)}
          onPlay={() => (elsewhere ? elsewhere.play() : item.onActivate(track, true))}
        >
          {cover}
        </CoverPlay>
      )}
      <span className={styles.labels}>
        <span className={styles.title}>
          <span className={styles.text}>
            <ObjectLink to={links.song?.ref ?? null} tabIndex={-1}>
              {track.title}
            </ObjectLink>
          </span>
          <CoverOfText track={track} />
          <OnlineTitleMarks track={track} unblock={unblock} onPlayMv={onPlayMv} star />
          <TrackSubtitle track={track} />
        </span>
        <TrackMetadata
          className={styles.fields}
          artist={artistNames(track)}
          album={track.album?.title ?? ''}
          artistContent={<LinkedArtists artists={links.artists} tabIndex={-1} />}
          albumContent={links.album && <LinkedAlbum album={links.album} tabIndex={-1} />}
        />
      </span>
      {playing && <PlayingMark active={!paused} label={t('table.nowPlaying')} />}
      {elsewhere && <ElsewhereMark platform={elsewhere.track.ref.platform} short />}
      <span className={styles.tail}>
        {track.durationMs === null ? '' : durationText(track.durationMs / 1000)}
      </span>
      <RowMore onMenu={(at) => item.onMenu(track, at)} />
    </OnlineRowShell>
  );
});

/** 右键在指针处开菜单：图块与最佳匹配的卡片共用 */
export function menuAt(event: MouseEvent, onMenu: (at: TablePoint) => void) {
  event.preventDefault();
  onMenu({ x: event.clientX, y: event.clientY });
}

/**
 * 搜索下拉里的一首在线曲目、一位在线艺人或一张在线专辑：与媒体库的行同高，左图 40，艺人是圆形。
 * 曲目下面一行是艺人与专辑、右边是时长；艺人与专辑下面一行先写种类，再写数目或署名与年份
 */
export function OnlineSuggestionRow({
  item,
  id,
  selected,
  onOpen,
  onPlay,
  onMenu,
}: {
  readonly item: MusicTrack | MusicArtist | MusicAlbum;
  readonly id: string;
  readonly selected: boolean;
  onOpen(): void;
  /** 给了时封面上出播放键，只给曲目 */
  onPlay?(): void;
  onMenu(at: TablePoint): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const playingKey = useAtomValueRawSync(playingOnlineKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const playing = onlineKey(item.ref) !== playingKey ? 'none' : audible ? 'active' : 'paused';
  const count = (value: number | null, one: MessageKey, many: MessageKey) =>
    value === null ? null : t(plural(value, one, many), { count: value });
  const line = (...parts: readonly (string | null | undefined)[]) => (
    <span className={styles.line}>{parts.filter(Boolean).join(FACT_GAP)}</span>
  );
  let title: string;
  let fields: ReactNode;
  const kind = 'durationMs' in item ? 'track' : 'name' in item ? 'artist' : 'album';
  if ('durationMs' in item) {
    title = item.title;
    fields = (
      <TrackMetadata
        className={styles.fields}
        artist={artistNames(item)}
        album={item.album?.title ?? ''}
      />
    );
  } else if ('name' in item) {
    title = item.name;
    fields = line(
      t('search.kindArtist'),
      count(item.albumCount, 'album.countOne', 'album.count'),
      count(item.trackCount, 'album.menuTracksOne', 'album.menuTracks'),
    );
  } else {
    title = item.title;
    fields = line(t('search.kindAlbum'), artistNames(item), item.releaseDate?.slice(0, 4));
  }
  const cover = 'name' in item ? item.avatar : item.artwork;
  const hint =
    'name' in item ? [] : [artistNames(item), 'durationMs' in item ? item.album?.title : ''];
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      className={styles.suggestion}
      data-online-suggestion={item.ref.id}
      data-play-row
      data-press-menu
      data-selected={selected || undefined}
      data-playing={playing !== 'none' || undefined}
      data-tip={[title, ...hint].filter(Boolean).join('\n')}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onOpen}
      onContextMenu={(event) => menuAt(event, onMenu)}
    >
      {onPlay ? (
        <CoverPlay playing={playing} opens={onlineKey(item.ref)} onPlay={onPlay}>
          <Cover src={cover} size={40} />
        </CoverPlay>
      ) : (
        <Cover src={cover} size={40} round={'name' in item} />
      )}
      <span className={styles.labels}>
        <Marked mark={<FavoriteStarMark kind={kind} target={item.ref} />}>
          <span className={styles.name}>{title}</span>
        </Marked>
        {fields}
      </span>
      {'durationMs' in item && item.durationMs !== null && (
        <span className={styles.tail}>{durationText(item.durationMs / 1000)}</span>
      )}
    </div>
  );
}
