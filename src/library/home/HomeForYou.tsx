import { Open16Regular, Play16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useState, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { Bone } from '../../kit/Bone.tsx';
import { ContextMenu } from '../../kit/context-menu/ContextMenu.tsx';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import { historyKey } from '../../nav/navHistory.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import { favoritesSubject } from '../../nav/places.ts';
import { onlineRadioKey } from '../../playback/onlineRadio.ts';
import type { RecordedSource } from '../../playback/playbackSource.ts';
import type { MusicPlatform, MusicPlaylist, MusicTrack } from '../../server/musicObjects.ts';
import type { MusicForYouCard } from '../../server/musicPersonal.ts';
import { MUSIC_DAILY_ID } from '../../server/musicProtocol.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { ObjectTileActions } from '../cover-tile/ObjectTile.tsx';
import { OnlineObjectMenu } from '../search/online/OnlineObjectMenu.tsx';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { OnlineArt } from '../search/online/OnlineTiles.tsx';
import { useOnlineTileActions } from '../search/online/useOnlineTileActions.ts';
import { useHomeServices } from './homeContext.ts';
import { HomeRail } from './HomeRail.tsx';
import { HomeRow } from './HomeRow.tsx';
import { SkeletonRail } from './HomeSkeleton.tsx';
import { PlatformBadge, useRowMarks, useRowSource } from './HomeSourceMenu.tsx';
import { useStationPlay } from './HomeStations.tsx';
import { HomeTallCard, TALL_SHAPE } from './HomeTallCard.tsx';
import type { OnlineRead } from './onlineRead.ts';
import { FavoriteStarMark } from '../../track/TitleMarks.tsx';

/** 卡对应的专辑、歌单或平台编好的电台；每日推荐与私人 FM 没有 */
const refOf = (card: MusicForYouCard) =>
  'playlist' in card
    ? card.playlist.ref
    : 'album' in card
      ? card.album.ref
      : 'station' in card
        ? card.station.ref
        : null;
/** 竖卡用的海报；封面有动态图而海报没有时不用海报，改播封面 */
const posterOf = ({
  poster,
  posterMotion,
  motion,
}: Pick<MusicPlaylist, 'poster' | 'posterMotion' | 'motion'>) =>
  posterMotion || !motion ? { poster, posterMotion } : {};
const platformOf = (card: MusicForYouCard): MusicPlatform =>
  'tracks' in card ? (card.tracks[0]?.ref.platform ?? 'wy') : (refOf(card)?.platform ?? 'wy');
const keyOf = (card: MusicForYouCard) =>
  `${platformOf(card)}:${card.kind}:${refOf(card)?.id ?? ''}`;
const cover = (src: string | null, at = 0) => (
  <OnlineArt key={at} cover={src} size={TALL_SHAPE.max} round={false} />
);

/** 平台推荐的歌单画成竖卡：有主要艺人时说明写艺人，没有时写首数或简介 */
export function HomePlaylistCard({
  item,
  card,
  mark,
  actions,
}: {
  /** 页面快照按它认回焦点所在的卡，同一行里唯一 */
  readonly item: string;
  readonly card: Extract<MusicForYouCard, { readonly kind: 'playlist' }>;
  readonly mark?: ReactNode;
  readonly actions: ObjectTileActions;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const { playlist } = card;
  const count = playlist.trackCount;
  const size = count
    ? t(plural(count, 'home.chartTracksOne', 'home.chartTracks'), { count })
    : (playlist.summary ?? playlist.description ?? '');
  return (
    <HomeTallCard
      item={item}
      name={playlist.title}
      covers={[cover(playlist.cover)]}
      coverMotion={playlist.motion}
      {...posterOf(playlist)}
      caption={card.reason ?? (card.artists ? '' : t('home.dailyPlaylist'))}
      mark={mark}
      title={playlist.title}
      titleMark={<FavoriteStarMark kind="playlist" target={playlist.ref} />}
      detail={card.artists ?? size}
      {...actions}
    />
  );
}

interface CardMenu {
  readonly at: TablePoint;
  readonly name: string;
  readonly items: readonly ContextMenuEntry[];
}

interface ForYouRailProps {
  readonly section: string;
  readonly title: string;
  readonly rowWidth: number;
  readonly cards: readonly MusicForYouCard[];
  readonly today: string;
  readonly tileActions: ReturnType<typeof useOnlineTileActions>['tileActions'];
  readonly openMenu: (menu: CardMenu) => void;
}

// 每日推荐等卡片和普通歌单分别管理菜单，开关任一菜单时都复用整排卡片
const ForYouRail = memo(function ForYouRail({
  section,
  title,
  rowWidth,
  cards,
  today,
  tileActions,
  openMenu,
}: ForYouRailProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const home = useHomeServices();
  const history = useService(historyKey);
  const objects = useService(objectOpenerKey);
  const player = useService(onlinePlayKey);
  const radio = useService(onlineRadioKey);
  const playStation = useStationPlay();
  const marks = useRowMarks(cards.map(platformOf));
  const count = (tracks: number | null) =>
    tracks === null
      ? ''
      : t(plural(tracks, 'home.chartTracksOne', 'home.chartTracks'), { count: tracks });
  const playTracks = async (card: { readonly tracks: readonly MusicTrack[] }) => {
    home.notify(null);
    const played: RecordedSource = { kind: 'home', subject: 'for-you', name: title };
    if (!(await player.play(card.tracks, 0, played))) home.notify('songs.playFailed');
  };
  const commands = (play: () => unknown, open?: () => void): ContextMenuEntry[] => [
    {
      kind: 'command',
      id: 'play',
      label: t('album.play'),
      icon: <Play16Regular />,
      onSelect: play,
    },
    ...(open
      ? [
          {
            kind: 'command',
            id: 'open',
            label: t('onlineList.open'),
            icon: <Open16Regular />,
            onSelect: open,
          } as const,
        ]
      : []),
  ];

  function render(card: MusicForYouCard) {
    const mark = marks && <PlatformBadge mark={marks(platformOf(card))} />;
    const item = keyOf(card);
    switch (card.kind) {
      case 'daily': {
        const play = (): unknown => playTracks(card);
        const name = t('home.dailySongs');
        const ref = { platform: platformOf(card), id: MUSIC_DAILY_ID };
        const open = () =>
          void objects.open({ kind: 'onlineList', list: { kind: 'daily', ref, title: name } });
        return (
          <HomeTallCard
            item={item}
            name={name}
            covers={card.tracks.slice(0, 4).map((track, at) => cover(track.artwork, at))}
            caption={today}
            mark={mark}
            title={name}
            detail={card.tracks
              .slice(0, 4)
              .map((track) => track.title)
              .join(t('album.nameSeparator'))}
            onOpen={open}
            onPlay={play}
            onMenu={(at) => openMenu({ at, name, items: commands(play, open) })}
          />
        );
      }
      case 'radio': {
        const [next] = card.tracks;
        const play = (): unknown =>
          (async () => {
            home.notify(null);
            const name = t('home.personalFm');
            if (!(await radio.start(platformOf(card), name, card.tracks)))
              home.notify('songs.playFailed');
          })();
        return (
          <HomeTallCard
            item={item}
            name={t('home.personalFm')}
            covers={[cover(next?.artwork ?? null)]}
            caption={t('home.personalFm')}
            mark={mark}
            title={next?.title ?? ''}
            detail={next?.artists.map((artist) => artist.name).join(t('album.nameSeparator')) ?? ''}
            onOpen={play}
            onPlay={play}
            onMenu={(at) => openMenu({ at, name: t('home.personalFm'), items: commands(play) })}
          />
        );
      }
      case 'liked': {
        const actions = tileActions(card.playlist);
        const name = t(platformOf(card) === 'wy' ? 'home.likedMusic' : 'home.liked');
        const subject = favoritesSubject({ source: platformOf(card), tab: 'tracks' });
        const open = () => history.navigate({ id: 'favorites', subject });
        const play = () => actions.onPlay?.();
        return (
          <HomeTallCard
            item={item}
            name={name}
            covers={[cover(card.playlist.cover)]}
            caption={t('home.likedCaption')}
            mark={mark}
            title={name}
            detail={count(card.playlist.trackCount)}
            onOpen={open}
            onPlay={play}
            onMenu={(at) => openMenu({ at, name, items: commands(play, open) })}
          />
        );
      }
      case 'playlist':
        return (
          <HomePlaylistCard
            item={item}
            card={card}
            mark={mark}
            actions={tileActions(card.playlist)}
          />
        );
      case 'station': {
        const { station } = card;
        const play = (): unknown => playStation(station);
        return (
          <HomeTallCard
            item={item}
            name={station.title}
            covers={[cover(station.artwork)]}
            coverMotion={station.motion}
            {...posterOf(station)}
            caption={card.reason ?? t('player.source.radio')}
            mark={mark}
            title={station.title}
            detail={card.reason ? t('player.source.radio') : ''}
            onOpen={play}
            onPlay={play}
            onMenu={(at) => openMenu({ at, name: station.title, items: commands(play) })}
          />
        );
      }
      case 'album': {
        const { album, poster, posterMotion } = card;
        return (
          <HomeTallCard
            item={item}
            name={album.title}
            covers={[cover(album.artwork)]}
            coverMotion={album.motion}
            poster={poster}
            posterMotion={posterMotion}
            caption={card.reason ?? t('home.albumPicks')}
            mark={mark}
            title={album.title}
            titleMark={<FavoriteStarMark kind="album" target={album.ref} />}
            detail={album.artists.map((artist) => artist.name).join(t('album.nameSeparator'))}
            {...tileActions(album)}
          />
        );
      }
    }
  }

  return (
    <HomeRail
      id={section}
      label={title}
      rowWidth={rowWidth}
      shape={TALL_SHAPE}
      items={cards}
      keyOf={keyOf}
      render={render}
    />
  );
});

/**
 * 为你推荐：登录了的平台给这位用户的每日推荐、电台、收藏与每日推荐歌单，一张竖卡一项。
 * 几家的卡排在一起时，封面右上角标出平台
 */
export function HomeForYou({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.forYou);
  return <HomeCardRow section="for-you" title={t('home.forYou')} read={read} rowWidth={rowWidth} />;
}

/** 一排带来由的竖卡：为你推荐，与平台画成大卡的各组 */
export function HomeCardRow({
  section,
  title,
  read,
  rowWidth,
}: {
  readonly section: string;
  readonly title: string;
  readonly read: OnlineRead<readonly MusicForYouCard[]>;
  readonly rowWidth: number;
}) {
  const locale = useAtomValueRawSync(localeAtom).active;
  const home = useHomeServices();
  const { tileActions, menu, closeMenu } = useOnlineTileActions(home.notify);
  const t = useAtomValueRawSync(translateAtom);
  const [cardMenu, setCardMenu] = useState<CardMenu | null>(null);
  const cards = read.status === 'ready' ? read.items : [];
  const source = useRowSource(cards.map(platformOf));
  if (read.status === 'failed' || (read.status === 'ready' && !cards.length)) return null;
  const today = new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }).format(
    new Date(),
  );
  return (
    <HomeRow section={section} title={title} source={source} loading={read.status === 'loading'}>
      {read.status === 'loading' ? (
        <SkeletonRail
          id={section}
          label={title}
          rowWidth={rowWidth}
          shape={TALL_SHAPE}
          items={TALL_SHAPE.per + 1}
        >
          <Bone
            width="var(--rail-item)"
            height="calc(var(--rail-item) * 4 / 3)"
            radius="var(--radius-card)"
          />
        </SkeletonRail>
      ) : (
        <ForYouRail
          section={section}
          title={title}
          rowWidth={rowWidth}
          cards={cards}
          today={today}
          tileActions={tileActions}
          openMenu={setCardMenu}
        />
      )}
      <OnlineObjectMenu menu={menu} onClose={closeMenu} onFailed={home.notify} />
      <ContextMenu
        modal
        at={cardMenu?.at ?? null}
        title={cardMenu?.name ?? ''}
        targetKey={cardMenu?.name ?? ''}
        backLabel={t('context.back')}
        onClose={() => setCardMenu(null)}
        isCurrent={() => true}
        items={cardMenu?.items ?? []}
      />
    </HomeRow>
  );
}
