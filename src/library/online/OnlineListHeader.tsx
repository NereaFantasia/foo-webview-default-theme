import { Button } from '@fluentui/react-components';
import { AlbumIcon16 } from '../../kit/albumIcons.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowShuffle24Regular,
  ArrowSync16Regular,
  CalendarLtr16Regular,
  Clock16Regular,
  DataBarVerticalAscending16Regular,
  Guitar16Regular,
  Headphones16Regular,
  Mic16Regular,
  MicOff16Regular,
  MoreHorizontal24Regular,
  MusicNote216Regular,
  Pause20Filled,
  Person16Regular,
  Play16Regular,
  Play20Filled,
  SlideMultiple16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom, type PluralPick } from '../../i18n/plural.ts';
import type { Translate } from '../../i18n/translate.ts';
import { MotionCover } from '../../covers/MotionCover.tsx';
import { qualityLabel, tierName } from '../../playback/musicPlatforms.ts';
import { AppleTierIcon, EditionMark, TierMark } from '../../playback/now-playing/SourceBadge.tsx';
import { ownerCover } from '../../playback/onlineLists.ts';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import type { MusicArtistCredit, MusicQuality } from '../../server/musicObjects.ts';
import type {
  MusicAlbumAbout,
  MusicListKind,
  MusicListOwners,
} from '../../server/musicProtocol.ts';
import { ExplicitMark, FavoriteStarMark } from '../../track/TitleMarks.tsx';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import {
  DETAIL_COVER,
  DETAIL_COVER_NARROW,
  DetailCoverFrame,
  DetailHeader,
  useDetailHeaderStyles,
} from '../detail/DetailHeader.tsx';
import type { DetailChip } from '../detail/DetailChips.tsx';
import { DetailIntro, introParagraphs } from '../detail/DetailIntro.tsx';
import { ARTIST_AVATAR, ArtistAvatar, ArtistRow, type ArtistEntry } from '../detail/ArtistRow.tsx';
import { durationText } from '../../table/cellText.ts';
import { FavoriteAlbumKey, FavoritePlaylistKey, FollowKey } from '../detail/FavoriteObjectKeys.tsx';
import { artistNames } from '../search/online/OnlineItems.tsx';
import { OnlineArtistAvatar } from './OnlineArtistAvatar.tsx';

type Owner = MusicListOwners[MusicListKind];

/** 多 P 视频的页头画面高度，CSS 像素；宽按 16:9 算出 448，窄屏的高度同专辑的 96 */
const VIDEO_COVER_HEIGHT = 252;

/** 普通专辑不写种类：页面本身已经看得出来 */
const ALBUM_KINDS = {
  album: null,
  single: 'onlineList.kind.single',
  ep: 'onlineList.kind.ep',
  compilation: 'artistAlbums.kind.compilation',
} as const;

/** 专辑或歌单的动态封面；没有时答 undefined */
export const ownerMotion = (owner: Owner) => ('motion' in owner ? owner.motion : undefined);

export const ownerName = (owner: Owner) => ('name' in owner ? owner.name : owner.title);

/** 页头标题下面写着的署名：专辑艺人，或多 P 视频的上传者；其余没有署名，答空串 */
export function ownerCredit(owner: Owner): string {
  if ('releaseDate' in owner) return artistNames(owner);
  return 'cover' in owner ? (owner.video?.owner?.name ?? '') : '';
}

/** 平台给的发行日期，按界面语言写完整的年月日；没有时答空串 */
export const releaseDay = (date: string | null | undefined, locale: string): string =>
  date
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(`${date}T00:00:00`))
    : '';

/** 今年的只写月日 */
function updatedDay(time: number, locale: string): string {
  const day = new Date(time);
  const thisYear = day.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(
    locale,
    thisYear ? { month: 'long', day: 'numeric' } : { dateStyle: 'long' },
  ).format(day);
}

function chipsOf(
  owner: Owner,
  about: MusicAlbumAbout | null,
  total: number,
  quality: MusicQuality | null,
  seconds: number | null,
  instrumental: boolean,
  saved: number | null,
  t: Translate,
  plural: PluralPick,
  locale: string,
): DetailChip[] {
  const tracks = (count: number | null) =>
    count === null ? '' : t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count });
  const note = <MusicNote216Regular />;
  const date = <CalendarLtr16Regular />;
  const noVocals = { text: instrumental ? t('song.instrumental') : '', icon: <MicOff16Regular /> };
  const common = {
    text: !quality
      ? ''
      : owner.ref.platform === 'am'
        ? tierName('am', quality)
        : qualityLabel(t, owner.ref.platform, quality),
    // Apple Music 没有逐档的徽章，标识作图标、名称写文字
    ...(!quality
      ? {}
      : owner.ref.platform === 'am'
        ? { icon: <AppleTierIcon quality={quality} /> }
        : {
            mark: (
              <TierMark
                platform={owner.ref.platform}
                quality={quality}
                label={qualityLabel(t, owner.ref.platform, quality)}
                size="small"
              />
            ),
          }),
  };
  if ('releaseDate' in owner) {
    const kind = owner.kind && ALBUM_KINDS[owner.kind];
    const count = owner.trackCount ?? total;
    // 取到的首数与专辑标的不一致时，时长之和不是整张的
    const length =
      seconds === null || count !== total
        ? null
        : t(plural(count, 'album.dropdownFootOne', 'album.dropdownFoot'), {
            count,
            minutes: Math.round(seconds / 60),
          });
    return [
      { text: about?.genre ?? '', icon: <Guitar16Regular /> },
      { text: kind ? t(kind) : '', icon: <AlbumIcon16 /> },
      {
        icon: date,
        text: releaseDay(owner.releaseDate, locale),
      },
      {
        text: saved === null ? tracks(count) : t('onlineList.saved', { saved, count }),
        icon: note,
        ...(length === null ? {} : { tooltip: length }),
      },
      noVocals,
      common,
      ...(about?.editions ?? []).map((name) => ({
        text: name,
        mark: (
          <EditionMark platform={owner.ref.platform} name={name}>
            {name}
          </EditionMark>
        ),
      })),
    ];
  }
  if ('cover' in owner) {
    const plays =
      owner.playCount === null
        ? ''
        : t('onlineList.plays', {
            count: new Intl.NumberFormat(locale, { notation: 'compact' }).format(owner.playCount),
          });
    const { video } = owner;
    const updated = <ArrowSync16Regular />;
    if (video) {
      return [
        {
          icon: <SlideMultiple16Regular />,
          text:
            owner.trackCount === null ? '' : t('online.video.parts', { count: owner.trackCount }),
        },
        {
          icon: <Clock16Regular />,
          text: video.durationMs === null ? '' : durationText(video.durationMs / 1000),
        },
        { text: plays, icon: <Play16Regular /> },
        {
          icon: date,
          text: releaseDay(video.releaseDate, locale),
        },
        common,
      ];
    }
    return [
      owner.kind === 'chart'
        ? { text: t('onlineList.kind.chart'), icon: <DataBarVerticalAscending16Regular /> }
        : { text: owner.creator?.name ?? '', icon: <Person16Regular /> },
      { text: tracks(owner.trackCount ?? total), icon: note },
      noVocals,
      owner.kind === 'chart'
        ? { text: owner.updateNote ?? '', icon: updated }
        : { text: plays, icon: <Headphones16Regular /> },
      {
        icon: updated,
        text:
          owner.kind === 'playlist' && owner.updatedAt !== undefined
            ? t('onlineList.updated', { date: updatedDay(owner.updatedAt, locale) })
            : '',
      },
    ];
  }
  return [
    { text: t('onlineList.kind.artist'), icon: <Mic16Regular /> },
    {
      icon: <AlbumIcon16 />,
      text:
        owner.albumCount === null
          ? ''
          : t(plural(owner.albumCount, 'onlineList.albumsOne', 'onlineList.albums'), {
              count: owner.albumCount,
            }),
    },
    { text: tracks(owner.trackCount), icon: note },
  ];
}

/** 页头的艺人署名：有平台 ID 的去艺人页，并带关注键 */
export function onlineArtistEntries(credits: readonly MusicArtistCredit[]): ArtistEntry[] {
  return credits.map((artist, index) => ({
    key: `${index}:${artist.ref?.id ?? artist.name}`,
    name: artist.name,
    to: artist.ref
      ? { kind: 'onlineList', list: { kind: 'artist', ref: artist.ref, title: artist.name } }
      : null,
    // 署名里只有名字与引用，头像、专辑数等收藏时没有，等刷新补
    ...(artist.ref
      ? {
          follow: (
            <FollowKey
              artist={{
                ref: artist.ref,
                name: artist.name,
                avatar: null,
                albumCount: null,
                trackCount: null,
              }}
            />
          ),
        }
      : {}),
  }));
}

/** 署名的头像，取自艺人页的数据 */
export const renderOnlineAvatar = (artist: ArtistEntry, active: boolean) => (
  <OnlineArtistAvatar
    artist={artist.to?.kind === 'onlineList' ? artist.to.list.ref : null}
    active={active}
  />
);

export interface OnlineListHeaderProps {
  readonly owner: Owner;
  /** 专辑的附带内容，取其中的介绍与流派；歌单的介绍在 `owner` 里 */
  readonly about: MusicAlbumAbout | null;
  /** 每日推荐在平台上没有对象：页头写今天的日期，不出收藏键 */
  readonly daily?: boolean;
  /** 已取到的曲目数，上游没给首数时写它 */
  readonly loaded: number;
  /** 专辑或多 P 视频各首共同的音质，见 `commonQuality`；不同或是其他列表时为 null */
  readonly quality: MusicQuality | null;
  /** 专辑各首的总时长，秒；没有一次取全或有一首时长不明时为 null */
  readonly seconds: number | null;
  /** 整张列表都是纯音乐 */
  readonly instrumental: boolean;
  /** 只收了一部分的资料库专辑收了几首，见 `usePartlySaved`；其余为 null */
  readonly saved: number | null;
  readonly narrow: boolean;
  /** 正在播的是从这张列表起播的：播放键换成暂停、继续 */
  readonly playing: boolean;
  readonly paused: boolean;
  readonly usable: boolean;
  onPlay(): unknown;
  onShuffle(): void;
  onMenu(point: { readonly x: number; readonly y: number }): void;
}

/** 在线列表的页头：照本地专辑详情页的骨架。动作作用于已取到的全部曲目，不受下方查找与排序影响 */
export function OnlineListHeader(props: OnlineListHeaderProps) {
  const { owner, narrow, playing, paused, usable } = props;
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const classes = useDetailHeaderStyles();
  const video = 'cover' in owner ? owner.video : undefined;
  const size = video
    ? narrow
      ? DETAIL_COVER_NARROW
      : VIDEO_COVER_HEIGHT
    : narrow
      ? DETAIL_COVER_NARROW
      : DETAIL_COVER;
  const width = video ? Math.round((size * 16) / 9) : size;
  const cover = ownerCover(owner);
  const round = 'avatar' in owner;
  const credits = 'releaseDate' in owner ? owner.artists : null;
  const artists = useMemo(() => onlineArtistEntries(credits ?? []), [credits]);
  const uploader = video?.owner;
  const subtitle = uploader ? (
    <ArtistRow
      artists={[{ key: 'owner', name: uploader.name, to: null }]}
      renderAvatar={() => (
        <ArtistAvatar
          src={
            uploader.avatar
              ? onlineCoverUrl(uploader.avatar, ARTIST_AVATAR * (globalThis.devicePixelRatio || 1))
              : null
          }
        />
      )}
    />
  ) : 'releaseDate' in owner ? (
    artists.length > 0 && <ArtistRow artists={artists} renderAvatar={renderOnlineAvatar} />
  ) : undefined;
  const words = 'releaseDate' in owner ? props.about : 'cover' in owner && !video ? owner : null;
  const intro = words?.description ? (
    <DetailIntro
      paragraphs={introParagraphs(words.description)}
      summary={words.summary ?? null}
      name={ownerName(owner)}
      credit={ownerCredit(owner)}
      cover={cover ? onlineCoverUrl(cover, 128) : ''}
    />
  ) : undefined;
  return (
    <DetailHeader
      cover={
        <DetailCoverFrame
          size={size}
          width={width}
          round={round}
          src={cover ? onlineCoverUrl(cover, size * (globalThis.devicePixelRatio || 1)) : ''}
        >
          <MotionCover motion={ownerMotion(owner)} />
        </DetailCoverFrame>
      }
      title={ownerName(owner)}
      translation={'subtitle' in owner ? owner.subtitle : undefined}
      mark={
        'releaseDate' in owner ? (
          <>
            {owner.explicit && <ExplicitMark />}
            <FavoriteStarMark kind="album" target={owner.ref} />
          </>
        ) : (
          'cover' in owner && <FavoriteStarMark kind="playlist" target={owner.ref} />
        )
      }
      subtitle={subtitle}
      intro={intro}
      chips={
        props.daily
          ? [
              {
                icon: <CalendarLtr16Regular />,
                text: new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date()),
              },
              {
                icon: <MusicNote216Regular />,
                text: t(plural(props.loaded, 'album.menuTracksOne', 'album.menuTracks'), {
                  count: props.loaded,
                }),
              },
            ]
          : chipsOf(
              owner,
              props.about,
              props.loaded,
              props.quality,
              props.seconds,
              props.instrumental,
              props.saved,
              t,
              plural,
              locale,
            )
      }
      narrow={narrow}
      tabsBelow={round}
      play={
        <PrimaryPlayButton
          raised
          className={classes.action}
          shape="circular"
          icon={playing && !paused ? <Pause20Filled /> : <Play20Filled />}
          disabled={!playing && !usable}
          data-detail-play
          onClick={props.onPlay}
        >
          {playing ? t(paused ? 'album.tileResume' : 'album.tilePause') : t('album.play')}
        </PrimaryPlayButton>
      }
      more={
        <>
          <Tooltip content={t('albumDetail.shuffle')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={classes.key}
              icon={<ArrowShuffle24Regular />}
              aria-label={t('albumDetail.shuffle')}
              disabled={!usable}
              data-detail-shuffle
              onClick={props.onShuffle}
            />
          </Tooltip>
          {props.daily ? null : 'releaseDate' in owner ? (
            <FavoriteAlbumKey album={owner} className={classes.key} />
          ) : 'cover' in owner ? (
            <FavoritePlaylistKey playlist={owner} className={classes.key} />
          ) : null}
          <Tooltip content={t('common.more')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={classes.key}
              icon={<MoreHorizontal24Regular />}
              aria-label={t('common.more')}
              data-detail-more
              data-key-shell
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                props.onMenu({ x: box.left, y: box.bottom });
              }}
            />
          </Tooltip>
        </>
      }
    />
  );
}
