import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { albumKeyOf, type Album } from '../../host/libraryContract.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { HomeAlbumCard } from './HomeAlbumCard.tsx';
import { useHomeServices } from './homeContext.ts';
import { DAILY_PICK_MIN, type HomePickReason } from './homeDailyPicks.ts';
import { homeAgo } from './homeModel.ts';
import { HomeRail, TILE_SHAPE, TILE_VARS } from './HomeRail.tsx';
import { HomeRow } from './HomeRow.tsx';

// 从播放统计挑出的两行专辑。统计读完才出，取不到或不够时整行不出，读取中也不占位

interface AlbumMenuProps {
  readonly rowWidth: number;
  readonly onMenu: (album: Album, at: TablePoint, owner: string) => void;
  readonly menuOwner: Atom<string | undefined>;
}

const REASON_LABELS: Readonly<Record<HomePickReason, MessageKey>> = {
  artist: 'home.pickArtist',
  stale: 'home.pickStale',
  unplayed: 'home.pickUnplayed',
};

function AlbumRow({
  section,
  title,
  items,
  rowWidth,
  onMenu,
  menuOwner,
}: AlbumMenuProps & {
  readonly section: string;
  readonly title: string;
  readonly items: readonly { readonly album: Album; readonly aside: string }[];
}) {
  return (
    <HomeRow section={section} title={title}>
      <HomeRail
        id={section}
        label={title}
        rowWidth={rowWidth}
        shape={TILE_SHAPE}
        items={items}
        keyOf={({ album }) => albumKeyOf(album)}
        render={({ album, aside }) => (
          <div style={TILE_VARS}>
            <HomeAlbumCard album={album} aside={aside} onMenu={onMenu} menuOwner={menuOwner} />
          </div>
        )}
      />
    </HomeRow>
  );
}

/** 今日精选：艺人行右端写来由 */
export function HomeDailyPicks(props: AlbumMenuProps) {
  const home = useHomeServices();
  const t = useAtomValueRawSync(translateAtom);
  const { status, daily } = useAtomValueRawSync(home.feed.state);
  if (status !== 'ready' || daily.length < DAILY_PICK_MIN) return null;
  return (
    <AlbumRow
      {...props}
      section="daily-picks"
      title={t('home.dailyPicks')}
      items={daily.map(({ album, reason }) => ({ album, aside: t(REASON_LABELS[reason]) }))}
    />
  );
}

/** 那年今日：艺人行右端写多久前初听或加入 */
export function HomeOnThisDay({ now, ...props }: AlbumMenuProps & { readonly now: number }) {
  const home = useHomeServices();
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const { status, statistics } = useAtomValueRawSync(home.feed.state);
  if (status !== 'ready' || !statistics.onThisDay.length) return null;
  return (
    <AlbumRow
      {...props}
      section="on-this-day"
      title={t('home.onThisDay')}
      items={statistics.onThisDay.map(({ album, kind, at }) => ({
        album,
        aside: t(kind === 'played' ? 'home.firstPlayedAgo' : 'home.addedAgo', {
          when: homeAgo(at, now, locale),
        }),
      }))}
    />
  );
}
