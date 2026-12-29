import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  albumGroupsAtom,
  groupedAlbumKeyOf,
  trackAlbumArtistOf,
  type Album,
} from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { listedAlbum } from '../album-detail/albumDetailOpen.ts';
import { albumsAtom } from '../albums.ts';
import { AlbumTileArt } from '../cover-tile/AlbumTileArt.tsx';
import type { ChannelQueryState } from './channelQuery.ts';
import type { HomeChannel } from './homeChannels.ts';
import type { HomeChannelTemplate } from './homeChannelTemplates.ts';
import { useHomeServices } from './homeContext.ts';
import { HomeTallCard } from './HomeTallCard.tsx';
import { useChannelQuery } from './useChannelQuery.ts';

/** 一张卡取回的曲目数：够从中找出四张不同的专辑与两位艺人 */
const CARD_TRACKS = 100;
const NO_RESULT = atom<ChannelQueryState | null>(null);

/** 一张频道卡：已保存的频道，或当作频道直接出内容的模板 */
export interface ChannelCard {
  readonly channel: HomeChannel;
  readonly template?: HomeChannelTemplate;
}

interface CardProps {
  readonly card: ChannelCard;
  onMenu(at: TablePoint, play: (() => void) | undefined): void;
}

/**
 * 我的频道里的一张竖卡：三行是首数、频道名与前两位艺人，封面是前四张不同专辑的拼图。
 * 卡进入视口时才建查询并取数，取到的结果在这张卡挂载期间保留
 */
export function HomeChannelCard(props: CardProps) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  // 方向键可能先把焦点移到占位卡上。加载过程中保留同一个打开按钮，不能换掉整棵子树
  return (
    <div ref={box}>
      <CardResult {...props} seen={seen} />
    </div>
  );
}

function useCardResult(channel: HomeChannel, seen: boolean) {
  const query = useChannelQuery(CARD_TRACKS, seen);
  const result = useAtomValueRawSync(query?.state ?? NO_RESULT);
  useEffect(() => {
    query?.setQuery(channel.query, channel.sort, true);
  }, [query, channel.query, channel.sort]);
  return result;
}

function CardResult({ seen, ...props }: CardProps & { readonly seen: boolean }) {
  const { channel } = props.card;
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const catalog = useAtomValueRawSync(albumsAtom);
  const groups = useAtomValueRawSync(albumGroupsAtom);
  const home = useHomeServices();
  const result = useCardResult(channel, seen);
  if (result?.status !== 'ready') return <CardFace {...props} />;
  const albums = new Map<string, Album>();
  const artists: string[] = [];
  for (const track of result.tracks) {
    const key = groupedAlbumKeyOf(track, groups);
    const album = key === null ? undefined : listedAlbum(catalog, key, groups);
    if (key !== null && album && albums.size < 4) albums.set(key, album);
    const artist = trackAlbumArtistOf(track).trim();
    if (artist && !artists.includes(artist) && artists.length < 3) artists.push(artist);
  }
  const [first = '', second = ''] = artists;
  const detail = !result.total
    ? t('home.channelEmpty')
    : artists.length > 2
      ? t('home.channelArtistsMore', { first, second })
      : artists.length > 1
        ? t('home.channelArtistPair', { first, second })
        : first;
  const start = result.tracks[0]?.handle;
  // 随机排序的频道打乱后播放；其余从排在第一的那首起
  const play = result.total
    ? () =>
        void home.playChannel(
          channel,
          channel.sort === 'random' || !start ? undefined : { row: 0, handle: start },
        )
    : undefined;
  return (
    <CardFace
      {...props}
      caption={t(plural(result.total, 'home.channelTracksOne', 'home.channelTracks'), {
        count: result.total,
      })}
      detail={detail}
      covers={[...albums].map(([key, album]) => (
        <AlbumTileArt key={key} album={album} />
      ))}
      play={play}
    />
  );
}

/** 卡面；结果还没取到时只有频道名 */
function CardFace({
  card,
  onMenu,
  caption = '',
  detail = '',
  covers = [],
  play,
}: CardProps & {
  readonly caption?: string;
  readonly detail?: string;
  readonly covers?: readonly ReactNode[];
  readonly play?: () => void;
}) {
  const home = useHomeServices();
  const { channel } = card;
  return (
    <HomeTallCard
      item={channel.id}
      name={channel.name}
      covers={covers}
      caption={caption}
      title={channel.name}
      detail={detail}
      onOpen={() => home.openChannel(channel)}
      onPlay={play}
      onMenu={(at) => onMenu(at, play)}
    />
  );
}
