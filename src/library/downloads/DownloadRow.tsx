import { Button, Text } from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  ArrowDownload16Regular,
  Dismiss16Regular,
  FolderOpen16Regular,
  MoreHorizontal16Regular,
  Play16Regular,
} from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useMemo,
  type DragEvent,
  type MouseEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import { albumGroupsAtom } from '../../host/libraryContract.ts';
import { dateFormat } from '../../i18n/formats.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { ProgressBar } from '../../kit/ProgressBar.tsx';
import { SlantTag } from '../../kit/SlantTag.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import { platformName, qualityLabel } from '../../playback/musicPlatforms.ts';
import { EditionMark, TierMark } from '../../playback/now-playing/SourceBadge.tsx';
import { onlineTracksAtom } from '../../playback/onlineTracks.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import { durationText } from '../../table/cellText.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { DownloadState } from '../../track/download/downloads.ts';
import { DOWNLOAD_PREFS } from '../../track/download/prefs.ts';
import { reasonKey } from '../../track/download/reasons.ts';
import type { DownloadItem } from '../../track/download/records.ts';
import { sizeScale, sizeText, speedText } from '../../track/download/transfer.ts';
import { PlayingMark } from '../../track/PlayingMark.tsx';
import { ExplicitMark, FavoriteStarMark, TitleMarks } from '../../track/TitleMarks.tsx';
import { LinkedAlbum, LinkedArtists } from '../../track/TrackCredits.tsx';
import { trackDisplayTitle } from '../../track/trackDisplayTitle.ts';
import { kiloHertz } from '../../track/trackFormat.ts';
import { musicTrackLinks, trackLinks } from '../../track/trackLinks.ts';
import { TrackMetadata } from '../../track/TrackMetadata.tsx';
import { useTrackPlayKey, type TrackPlayKeyProps } from '../../track/TrackPlayKey.tsx';
import { Cover } from '../search/online/OnlineItems.tsx';
import type { SearchListItemProps } from '../search/SearchResultList.tsx';
import styles from './DownloadsPage.module.css';
import { FACT_GAP } from '../../kit/factGap.ts';

/** 行里能按的命令 */
export interface DownloadRowActions {
  remove(id: string): void;
  retry(id: string): void;
  /** 解除暂停，并把这一首排到下一个下 */
  resume(id: string): void;
  play(item: DownloadItem): void;
  reveal(path: string): void;
  /** 起拖 `items`，`lead` 是按下的那一首 */
  drag(event: DragEvent, items: readonly DownloadItem[], lead: DownloadItem): void;
}

interface DownloadRowProps extends SearchListItemProps<DownloadItem> {
  readonly item: DownloadItem;
  /** 媒体库里的这个文件；没有时标题、艺人与专辑去在线的页面 */
  readonly local: LibraryTrack | undefined;
  /** 已完成但找不到文件 */
  readonly gone: boolean;
  readonly playing: TrackPlayKeyProps['playing'];
  /** 这一首正在下时的进度 */
  readonly active: DownloadState['active'];
  /** 队列、这个平台或整个下载停着 */
  readonly held: boolean;
  readonly logo: string | null;
  /** 当前账号是否是该平台会员，用于决定未完成行是否标 VIP */
  readonly member: boolean;
  readonly actions: DownloadRowActions;
}

/** 今天与昨天写时刻，更早写月日 */
function useWhen(): (at: number) => string {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  return (at) => {
    const date = new Date(at);
    const day = new Date();
    const time = () => dateFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date);
    if (date.toDateString() === day.toDateString()) return t('download.today', { time: time() });
    day.setDate(day.getDate() - 1);
    if (date.toDateString() === day.toDateString())
      return t('download.yesterday', { time: time() });
    return dateFormat(locale, { month: 'short', day: 'numeric' }).format(date);
  };
}

/** `links` 是标题、艺人与专辑各自的去处；`source` 是平台上的单曲页，下完的行也能去 */
function useLinks({ track }: DownloadItem, local: LibraryTrack | undefined) {
  const online = useAtomValueRawSync(onlineTracksAtom);
  const groups = useAtomValueRawSync(albumGroupsAtom);
  const own = useMemo(() => musicTrackLinks(track), [track]);
  return {
    links: local ? trackLinks(local, online, groups) : own,
    source: own.song?.ref ?? null,
  };
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

export function DownloadRow({
  item,
  local,
  gone,
  playing,
  active,
  held,
  logo,
  member,
  actions,
  ...row
}: DownloadRowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const { unit } = useAtomValueRawSync(DOWNLOAD_PREFS.atom);
  const controls = useViewControlStyles();
  const when = useWhen();
  const { id, track, status } = item;
  const { links, source } = useLinks(item, local);
  const title = local ? trackDisplayTitle(local) : track.title;
  const artist = links.artists.map(({ text }) => text).join(t('album.nameSeparator'));
  const album = links.album?.text ?? '';
  const playKey = useTrackPlayKey(playing, () => actions.play(item));
  const playIcon = playing === 'none' ? <Play16Regular /> : playKey.icon;

  // 键不进 Tab 次序：键盘在列表里移动，命令走菜单
  const key = (
    label: string,
    icon: ReactElement,
    onClick: (event: MouseEvent<HTMLElement>) => void,
  ) => (
    <Tooltip content={label} relationship="label">
      <Button
        appearance="subtle"
        className={controls.icon}
        icon={icon}
        tabIndex={-1}
        onClick={onClick}
      />
    </Tooltip>
  );

  let progress: string | null = null;
  if (status === 'waiting') {
    if (!active) progress = t(held ? 'download.paused' : 'download.waiting');
    else if (active.phase === 'tagging') progress = t('download.tagging');
    else if (active.size) {
      const scale = sizeScale(locale, unit, active.size);
      progress = t('download.progress', {
        received: scale.number(active.received),
        size: scale.number(active.size),
        unit: scale.unit,
      });
    } else progress = sizeText(locale, unit, active.received);
  }

  // 上游没报大小、或速率为 0 时不估剩余时间
  let rate: { readonly speed: string; readonly left: string } | null = null;
  if (active?.phase === 'loading' && active.speed !== null) {
    const { received, size, speed } = active;
    rate = {
      speed: speedText(locale, unit, speed),
      left: size && speed > 0 ? durationText(Math.ceil((size - received) / speed)) : '',
    };
  }

  const accessTag =
    status !== 'done' &&
    !track.playable &&
    (track.access === 'purchase' || (track.access === 'vip' && !member))
      ? t(track.access === 'vip' ? 'online.vip' : 'online.purchase')
      : null;
  const specTip =
    local && local.codec
      ? [
          local.codec.trim().toUpperCase(),
          local.sampleRate > 0 ? `${kiloHertz(local.sampleRate)} kHz` : '',
          local.bitrate > 0 ? `${local.bitrate} kbps` : '',
        ]
          .filter(Boolean)
          .join(FACT_GAP)
      : undefined;
  const failure =
    status === 'failed' ? t('download.failed', { reason: t(reasonKey(item.reason)) }) : null;
  const sourceName = platformName(t, track.ref.platform);
  const platform = (
    <div className={styles.platform}>
      <PlatformMark logo={logo} />
      <span className={styles.provider} data-tip={sourceName}>
        <ObjectLink to={source} tabIndex={-1}>
          {sourceName}
        </ObjectLink>
      </span>
    </div>
  );
  const credits = (
    <TrackMetadata
      share
      artist={artist}
      album={album}
      artistContent={<LinkedArtists artists={links.artists} tabIndex={-1} />}
      albumContent={<LinkedAlbum album={links.album} tabIndex={-1} />}
    />
  );

  return (
    <div
      id={row.id}
      role="option"
      aria-selected={row.selected}
      aria-posinset={row.position}
      aria-setsize={row.total}
      className={styles.row}
      data-press-menu
      data-incomplete={status !== 'done' || undefined}
      data-gone={gone || undefined}
      data-selected={row.selected || undefined}
      data-focused={row.focused || undefined}
      data-playing={playing !== 'none' || undefined}
      draggable
      onDragStart={(event) => actions.drag(event, row.lift(item), item)}
      onClick={(event) => {
        if (event.detail < 2)
          row.onSelect(item, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey });
      }}
      onDoubleClick={(event) => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) row.onActivate(item, true);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        row.onMenu(item, { x: event.clientX, y: event.clientY });
      }}
    >
      <Cover src={track.artwork} size={40} />
      <div className={styles.names}>
        <div className={styles.titleLine}>
          <Text block truncate wrap={false} className={styles.title} data-tip={title}>
            <ObjectLink to={links.song?.ref ?? null} tabIndex={-1}>
              {title}
            </ObjectLink>
          </Text>
          <TitleMarks>
            {playing !== 'none' && (
              <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />
            )}
            {track.explicit && <ExplicitMark />}
            <FavoriteStarMark kind="track" target={track.ref} />
            {status === 'done' && item.adm && (
              <span className={styles.editionMark}>
                <EditionMark platform={track.ref.platform} name="Apple Digital Master">
                  {null}
                </EditionMark>
              </span>
            )}
            {accessTag && <SlantTag size="small">{accessTag}</SlantTag>}
          </TitleMarks>
        </div>
        {status === 'done' ? (
          credits
        ) : (
          <div className={styles.byline}>
            {platform}
            {credits}
          </div>
        )}
      </div>
      {status === 'waiting' && (
        <div className={styles.progress} data-active={active !== null || undefined}>
          {active && (
            <ProgressBar
              value={active.size ? active.received / active.size : undefined}
              max={1}
              aria-label={title}
            />
          )}
          <div
            className={styles.progressText}
            data-tip={[progress, rate?.speed, rate?.left].filter(Boolean).join(FACT_GAP)}
          >
            <span>{progress}</span>
            {rate && (
              <span className={styles.rate}>
                <span>{rate.speed}</span>
                {rate.left && <span>{rate.left}</span>}
              </span>
            )}
          </div>
        </div>
      )}
      {failure && (
        <span className={styles.failed} data-tip={failure}>
          {failure}
        </span>
      )}
      {status === 'done' && (
        <>
          {platform}
          <span className={styles.quality} data-tip={specTip}>
            {item.quality && (
              <TierMark
                platform={track.ref.platform}
                quality={item.quality}
                label={qualityLabel(t, track.ref.platform, item.quality)}
                size="small"
                glyph
              />
            )}
          </span>
          <span className={styles.size}>
            {gone ? t('download.missing') : item.bytes ? sizeText(locale, unit, item.bytes) : null}
          </span>
          <span className={styles.time}>{when(item.at)}</span>
        </>
      )}
      <div className={styles.keys} onClick={stop} onDoubleClick={stop} onPointerDown={stop}>
        {status === 'done' &&
          !gone &&
          key(playKey.label, playIcon, (event) => playKey.run(event.detail))}
        {status === 'waiting' &&
          held &&
          !active &&
          key(t('download.resume'), <ArrowDownload16Regular />, () => actions.resume(id))}
        {status === 'waiting' &&
          key(t('download.cancel'), <Dismiss16Regular />, () => actions.remove(id))}
        {status === 'failed' &&
          key(t('download.retry'), <ArrowClockwise16Regular />, () => actions.retry(id))}
        {gone && key(t('download.again'), <ArrowClockwise16Regular />, () => actions.retry(id))}
        {(status === 'failed' || gone) &&
          key(t('download.forget'), <Dismiss16Regular />, () => actions.remove(id))}
        {status === 'done' && !gone && (
          <>
            {key(t('download.reveal'), <FolderOpen16Regular />, () => {
              if (item.path) actions.reveal(item.path);
            })}
            {key(t('common.more'), <MoreHorizontal16Regular />, (event) => {
              const box = event.currentTarget.getBoundingClientRect();
              row.onMenu(item, { x: box.left, y: box.bottom });
            })}
          </>
        )}
      </div>
    </div>
  );
}
