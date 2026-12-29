import { Button, Link, Persona, Skeleton, makeStyles, tokens } from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import type { Track } from 'foo-webview-sdk';
import {
  CoinMultiple16Regular,
  Play20Regular,
  Star16Regular,
  ThumbLike16Regular,
} from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { useAtomValueRawSync } from 'jotai/react';
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { Bone } from '../kit/Bone.tsx';
import { FadeImage } from '../kit/FadeImage.tsx';
import { useExternalLinks } from '../kit/external-link/ExternalLinkProvider.tsx';
import { ReadableText } from '../kit/external-link/ReadableText.tsx';
import { useService } from '../kit/useService.ts';
import { ObjectLink } from '../nav/ObjectLink.tsx';
import { musicClientKey } from '../playback/musicClient.ts';
import { currentTrackAtom } from '../playback/playback.ts';
import { onlineCoverUrl, onlineInfoOf, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { useArtistAvatar } from '../playback/useArtistAvatar.ts';
import type { MusicArtistCredit, MusicTrack } from '../server/musicObjects.ts';
import type { MusicVideoInfo, MusicVideoSeries } from '../server/musicVideo.ts';
import { LinkedAlbum, LinkedArtists, TrackArtists } from '../track/TrackCredits.tsx';
import { musicTrackLinks } from '../track/trackLinks.ts';
import type { VideoState } from './videoService.ts';
import { agoText, compactCount, descriptionParts, loadVideoInfo } from './videoInfo.ts';
import styles from './VideoInfo.module.css';

/** 头像与原曲封面的显示尺寸，像素 */
const AVATAR_PX = 40;
const SONG_COVER_PX = 56;

const useStyles = makeStyles({
  // 时间点与链接沿用正文的字号与行高
  stamp: { fontSize: 'inherit', lineHeight: 'inherit', verticalAlign: 'baseline' },
  placeholder: {
    alignSelf: 'stretch',
    display: 'flex',
    flexDirection: 'column',
    rowGap: tokens.spacingVerticalS,
  },
});

const sized = (url: string | undefined | null, css: number) =>
  url ? onlineCoverUrl(url, css * (globalThis.devicePixelRatio || 1)) : undefined;

/** 在线视频按平台与 ID、本地视频按文件取一次；换曲时中止上一次。还在取时答 undefined */
function useInfo(state: VideoState, handle: string | null): MusicVideoInfo | null | undefined {
  const music = useService(musicClientKey);
  const [found, setFound] = useState<{ key: string; info: MusicVideoInfo | null } | null>(null);
  const platform = state.online?.platform;
  const id = state.online?.id;
  const key = platform && id ? `${platform}:${id}` : (handle ?? '');
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    void loadVideoInfo(
      platform && id ? { online: { platform, id } } : { handle: key },
      { online: (ref, signal) => music.videoInfo(ref, { signal }) },
      abort.signal,
    ).then((info) => {
      if (!abort.signal.aborted) setFound({ key, info });
    });
    return () => abort.abort();
  }, [key, platform, id, music]);
  if (!key) return null;
  return found?.key === key ? found.info : undefined;
}

/** 信息卡的内容：曲目本身带的，加上另取的视频信息 */
export interface VideoInfoModel {
  readonly track: Track;
  /** 在线曲目的记录；本地文件为 null */
  readonly online: MusicTrack | null;
  /** 另取的视频信息；还在取时为 undefined，取不到时为 null */
  readonly info: MusicVideoInfo | null | undefined;
}

/**
 * 视频页一级取信息卡的内容：换曲时就开始取，卡开不开都取。
 * 只给视频：在线视频取画面途中也算，本地文件要等读出视频轨
 */
export function useVideoInfo(state: VideoState): VideoInfoModel | null {
  const track = useAtomValueRawSync(currentTrackAtom);
  const online = onlineInfoOf(track?.path ?? '', useAtomValueRawSync(onlineTracksAtom));
  const video = state.online !== null || state.status === 'ready';
  const info = useInfo(state, !video || state.online ? null : (track?.handle ?? null));
  return track && video ? { track, online: online ?? null, info } : null;
}

/** 除了标题还有没有可看的；在线视频的信息还在取时算有 */
export function hasVideoInfo({ track, online, info }: VideoInfoModel): boolean {
  if (online?.artists.length || track.artists.some((name) => name.trim()) || track.date)
    return true;
  if (online && (info === undefined || online.playCount !== undefined || online.releaseDate))
    return true;
  return Boolean(
    info &&
    (info.description ||
      info.tags.length ||
      info.song ||
      info.series ||
      info.plays !== null ||
      info.original !== null),
  );
}

function Count({
  icon,
  label,
  value,
  locale,
}: {
  readonly icon: ReactElement;
  readonly label: string;
  readonly value: number | null;
  readonly locale: string;
}) {
  if (value === null) return null;
  return (
    <span className={styles.count} aria-label={`${label} ${value}`} data-tip={label}>
      {icon}
      {compactCount(value, locale)}
    </span>
  );
}

/** 署名一行。平台的曲目记录不带头像时，用艺人页的那一张 */
function Author({
  name,
  credit,
  track,
  followers,
  locale,
}: {
  readonly name: string;
  readonly credit: MusicArtistCredit | undefined;
  readonly track: Track;
  readonly followers: number | null;
  readonly locale: string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const root = useRef<HTMLDivElement>(null);
  const fetched = useArtistAvatar(credit?.avatar ? null : (credit?.ref ?? null), root);
  return (
    <Persona
      ref={root}
      size="large"
      avatar={{ name, image: { src: sized(credit?.avatar ?? fetched, AVATAR_PX) } }}
      primaryText={<TrackArtists track={track} className={styles.authors} />}
      secondaryText={
        followers === null
          ? undefined
          : t('videoInfo.followers', { count: compactCount(followers, locale) })
      }
    />
  );
}

/** 简介：收起时只露前几行，放不下才出「展开」；时间点跳到那一刻，链接在外部浏览器打开 */
function Description({
  text,
  duration,
  onSeek,
}: {
  readonly text: string;
  readonly duration: number;
  readonly onSeek: (seconds: number) => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const links = useExternalLinks();
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);
  return (
    <>
      <div ref={body} className={styles.description} data-expanded={expanded || undefined}>
        {descriptionParts(text, duration).map((part, index) =>
          part.seconds === undefined ? (
            <ReadableText key={index} text={part.text} onOpen={(url) => void links.open(url)} />
          ) : (
            <Link key={index} className={classes.stamp} onClick={() => onSeek(part.seconds ?? 0)}>
              {part.text}
            </Link>
          ),
        )}
      </div>
      {(overflows || expanded) && (
        <Button
          appearance="transparent"
          size="small"
          className={styles.toggle}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'videoInfo.less' : 'videoInfo.more')}
        </Button>
      )}
    </>
  );
}

/** MV 对应的歌曲：能播放、能进专辑页 */
function Song({
  song,
  onPlay,
}: {
  readonly song: MusicTrack;
  readonly onPlay: (track: MusicTrack) => Promise<boolean>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const [failed, setFailed] = useState(false);
  const links = musicTrackLinks(song);
  const controls = useViewControlStyles();
  const cover = sized(song.artwork, SONG_COVER_PX);
  return (
    <div className={styles.song}>
      <h3 className={styles.heading}>{t('videoInfo.music')}</h3>
      <div className={styles.songRow}>
        <span className={styles.cover}>{cover && <FadeImage src={cover} alt="" />}</span>
        <div className={styles.songText}>
          <span className={styles.songTitle}>
            <ObjectLink to={links.song?.ref ?? null}>{song.title}</ObjectLink>
          </span>
          <LinkedArtists artists={links.artists} className={styles.songMeta} />
          {links.album && <LinkedAlbum album={links.album} className={styles.songMeta} />}
        </div>
        <Button
          appearance="subtle"
          className={controls.plain}
          icon={<Play20Regular />}
          onClick={() => void onPlay(song).then((ok) => setFailed(!ok))}
        >
          {t('videoInfo.playSong')}
        </Button>
      </div>
      {failed && (
        <span className={styles.failed} role="status">
          {t('songs.playFailed')}
        </span>
      )}
    </div>
  );
}

/**
 * 视频所在的合集：点名字到合集的列表页并定位到 `playing` 这一集；「播放合集」把整个合集换进专用列表，
 * 正在放的这一集接着放
 */
function Series({
  series,
  playing,
  onPlay,
}: {
  readonly series: MusicVideoSeries;
  /** 正在放的这一集的曲目 ID */
  readonly playing: string | undefined;
  readonly onPlay: (series: MusicVideoSeries) => Promise<boolean>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const [failed, setFailed] = useState(false);
  const list = { kind: 'playlist', ref: series.ref, title: series.title } as const;
  const controls = useViewControlStyles();
  return (
    <div className={styles.seriesBlock}>
      <div className={styles.seriesRow}>
        <ObjectLink
          to={{ kind: 'onlineList', list: playing ? { ...list, focus: playing } : list }}
          className={styles.series}
        >
          {t('videoInfo.series', { title: series.title, index: series.index, count: series.count })}
        </ObjectLink>
        <Button
          appearance="subtle"
          className={controls.plain}
          icon={<Play20Regular />}
          onClick={() => void onPlay(series).then((ok) => setFailed(!ok))}
        >
          {t('videoInfo.playSeries')}
        </Button>
      </div>
      {failed && (
        <span className={styles.failed} role="status">
          {t('songs.playFailed')}
        </span>
      )}
    </div>
  );
}

/**
 * 信息卡：作者、数据、标签与系列、MV 对应的歌曲与简介。
 * 署名、日期与播放数先取曲目本身的，视频信息到了再补上其余几项，没到时那几项先显示占位
 */
export function VideoInfoCard({
  model,
  duration,
  onSeek,
  onPlaySong,
  onPlaySeries,
}: {
  readonly model: VideoInfoModel;
  /** 简介里超过它（秒）的时间点不可点 */
  readonly duration: number;
  readonly onSeek: (seconds: number) => void;
  readonly onPlaySong: (track: MusicTrack) => Promise<boolean>;
  readonly onPlaySeries: (series: MusicVideoSeries) => Promise<boolean>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const classes = useStyles();
  const [now] = useState(() => Date.now());
  const { track, online, info } = model;
  const author = online?.artists[0];
  const authorName = author?.name ?? track.artists[0] ?? '';
  const plays = info?.plays ?? online?.playCount ?? null;
  // 平台给了发布时刻就按它，只有日期的按当天零点算；本地的日期标签原样显示
  const day = online?.releaseDate ? Date.parse(`${online.releaseDate}T00:00:00`) : Number.NaN;
  const at = info?.publishedAt ?? (Number.isNaN(day) ? null : day);
  const exact =
    at === null
      ? null
      : new Intl.DateTimeFormat(locale, {
          dateStyle: 'long',
          ...(info?.publishedAt ? { timeStyle: 'short' } : {}),
        }).format(at);
  const when = at === null ? (online ? null : track.date || null) : agoText(at, now, locale);
  const series = info?.series;
  const facts: ReactNode[] = [
    plays === null ? null : t('onlineList.plays', { count: compactCount(plays, locale) }),
    when &&
      (exact ? (
        <Tooltip content={exact} relationship="description">
          <span tabIndex={0}>{when}</span>
        </Tooltip>
      ) : (
        when
      )),
    info?.original === true ? t('videoInfo.original') : null,
    info?.original === false ? t('videoInfo.reposted') : null,
  ].filter(Boolean);
  return (
    <div className={styles.root}>
      {authorName && (
        <Author
          name={authorName}
          credit={author}
          track={track}
          followers={info?.followers ?? null}
          locale={locale}
        />
      )}
      <div className={styles.stats}>
        {facts.map((fact, index) => (
          <Fragment key={index}>
            {index > 0 && ' · '}
            {fact}
          </Fragment>
        ))}
        <Count
          icon={<ThumbLike16Regular />}
          label={t('videoInfo.likes')}
          value={info?.likes ?? null}
          locale={locale}
        />
        <Count
          icon={<CoinMultiple16Regular />}
          label={t('videoInfo.coins')}
          value={info?.coins ?? null}
          locale={locale}
        />
        <Count
          icon={<Star16Regular />}
          label={t('videoInfo.favorites')}
          value={info?.favorites ?? null}
          locale={locale}
        />
      </div>
      {info === undefined && (
        <Skeleton className={classes.placeholder} aria-label={t('videoInfo.loading')}>
          <Bone height="12px" />
          <Bone height="12px" />
          <Bone width="60%" height="12px" />
        </Skeleton>
      )}
      {info && info.tags.length > 0 && (
        <ul className={styles.tags} aria-label={t('videoInfo.tags')}>
          {info.tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
      )}
      {series && (
        <Series
          key={series.ref.id}
          series={series}
          playing={online?.ref.id}
          onPlay={onPlaySeries}
        />
      )}
      {info?.song && <Song key={info.song.ref.id} song={info.song} onPlay={onPlaySong} />}
      {info?.description && (
        <Description
          key={info.description}
          text={info.description}
          duration={duration}
          onSeek={onSeek}
        />
      )}
    </div>
  );
}
