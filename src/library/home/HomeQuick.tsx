import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  Add16Regular,
  ArrowShuffle20Regular,
  Library20Regular,
  List20Regular,
  Pin16Regular,
  PinOff16Regular,
  Play16Filled,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import {
  albumGroupsAtom,
  albumKeyOf,
  builtinAlbumKeyOf,
  resolveAlbumKey,
  type Album,
  type AlbumKey,
} from '../../host/libraryContract.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import type { OnlineListSubject } from '../../nav/places.ts';
import type { RecordedSource } from '../../playback/playbackSource.ts';
import { useListCover } from '../../playback/useListCover.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { musicTrackLinks } from '../../track/trackLinks.ts';
import { FavoriteStarMark, Marked } from '../../track/TitleMarks.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { albumDetailKey } from '../album-detail/albumDetail.ts';
import { albumsAtom } from '../albums.ts';
import { SettledHover } from '../cover-tile/SettledHover.tsx';
import { OnlineObjectMenu } from '../search/online/OnlineObjectMenu.tsx';
import { Cover } from '../search/online/OnlineItems.tsx';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { useOnlineTileActions } from '../search/online/useOnlineTileActions.ts';
import { SongArt } from '../SongArt.tsx';
import { useHomeServices } from './homeContext.ts';
import { feedLoading } from './homeFeed.ts';
import { listenedPlatform, orderRecent, type HomeListened } from './homeListened.ts';
import { homeAgo } from './homeModel.ts';
import { HomePinDialog } from './HomePinDialog.tsx';
import { homePinKey, type HomePin } from './homePins.ts';
import { QuickSkeleton } from './HomeSkeleton.tsx';
import { PlatformBadge, useRowMarks } from './HomeSourceMenu.tsx';
import { HomeTrackMenu, type HomeTrackMenuState } from './HomeTrackMenu.tsx';
import styles from './HomeQuick.module.css';

const PIN_LABELS = {
  album: 'place.albums',
  playlist: 'place.playlist',
  channel: 'place.channel',
} as const;

const useStyles = makeStyles({
  unpin: { minWidth: '28px', maxWidth: '28px', height: '28px' },
  notice: { marginBottom: tokens.spacingVerticalM },
});

interface QuickEntry {
  readonly key: string;
  readonly name: string;
  /** 名字后的标记 */
  readonly titleMark?: ReactNode;
  readonly detail: string;
  /** 固定的入口；最近播放的条目没有 */
  readonly pin?: HomePin;
  readonly art: ReactNode;
  /** 在线条目所在的平台；几家混在一起时封面上标出 */
  readonly platform?: MusicPlatform;
  /** 固定的对象已经不在了：打不开，只能取消固定 */
  readonly unavailable?: boolean;
  readonly open: () => void;
  /** 悬停出现的播放键；不给时不出 */
  readonly play?: () => unknown;
  readonly menu?: (at: TablePoint) => void;
}

/** 最近播放的一项，`playedAt` 是 Unix 毫秒，不知道时刻时为 null */
type RecentEntry = QuickEntry & { readonly playedAt: number | null };

/** 收听记录归出来的歌单没带自己的封面：读到了画它，读不到画 `fallback` */
function ListArt({
  list,
  fallback,
}: {
  readonly list: OnlineListSubject;
  readonly fallback: ReactNode;
}) {
  const url = useListCover(list);
  return url === null ? fallback : <Cover src={url ?? null} size={56} />;
}

export function quickColumns(rowWidth: number): number {
  return rowWidth > 720 ? 4 : rowWidth > 480 ? 3 : 2;
}

/**
 * 首页顶部的快捷入口：固定的在前，余下的位置按最后播放的时刻放本地最近播放的专辑与在线条目，
 * 最后两格是全库随机与管理固定入口。格数随行宽取 8 格或 6 格；固定的放不下时最后一格改报总数，仍打开同一个对话框
 */
export function HomeQuick({
  rowWidth,
  now,
  onMenu,
}: {
  readonly rowWidth: number;
  /** 算「昨天听过」用的当前时刻，Unix 毫秒 */
  readonly now: number;
  readonly onMenu: (album: Album, at: { x: number; y: number }, owner: string) => void;
}) {
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const home = useHomeServices();
  const albumDetail = useService(albumDetailKey);
  const objects = useService(objectOpenerKey);
  const player = useService(onlinePlayKey);
  const { tileActions, menu: listMenu, closeMenu } = useOnlineTileActions(home.notify);
  const [trackMenu, setTrackMenu] = useState<HomeTrackMenuState | null>(null);
  const listened = useAtomValueRawSync(home.online.listened);
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const state = useAtomValueRawSync(home.pins.state);
  const choices = useAtomValueRawSync(home.pinChoices);
  const catalog = useAtomValueRawSync(albumsAtom);
  const groups = useAtomValueRawSync(albumGroupsAtom);
  const feed = useAtomValueRawSync(home.feed.state);
  const busy = useAtomValueRawSync(home.busy);
  const [open, setOpen] = useState(false);
  const columns = quickColumns(rowWidth);
  // 最后两格留给全库随机与管理固定入口
  const slots = (columns === 4 ? 8 : 6) - 2;
  const current = new Map(choices.map((pin) => [homePinKey(pin), pin]));
  // 固定的专辑记的是宿主规则的键，经分组表换成当前清单的键再找
  const albumOfPin = (saved: HomePin) => {
    if (saved.kind !== 'album') return undefined;
    const key = resolveAlbumKey(saved.subject as AlbumKey, groups);
    return catalog.albums.find((album) => albumKeyOf(album) === key);
  };
  const pinnedAlbums = new Set(
    state.items.flatMap((saved) => {
      const album = albumOfPin(saved);
      return album ? [albumKeyOf(album)] : [];
    }),
  );
  const glyph = (kind: HomePin['kind'] | undefined): ReactNode => (
    <span className={styles.glyph} aria-hidden>
      {kind === 'channel' ? <Library20Regular /> : <List20Regular />}
    </span>
  );
  const localAlbum = (album: Album, key: string) => ({
    art: <SongArt album={album} size={56} />,
    play: () => void home.playAlbum(album),
    menu: (at: TablePoint) => onMenu(album, at, key),
  });
  const entries: QuickEntry[] = state.items.slice(0, slots).map((saved) => {
    const key = homePinKey(saved);
    const album = albumOfPin(saved);
    const pin =
      current.get(key) ??
      (album && current.get(homePinKey({ kind: 'album', subject: builtinAlbumKeyOf(album) })));
    const shown = pin?.kind === 'album' && album;
    return {
      key,
      name: pin?.name ?? saved.name,
      detail: t(pin ? PIN_LABELS[pin.kind] : 'home.pinUnavailable'),
      pin: saved,
      ...(shown
        ? localAlbum(shown, key)
        : {
            art: pin?.kind === 'album' ? <SongArt album={undefined} size={56} /> : glyph(pin?.kind),
          }),
      unavailable: !pin,
      open: () => pin && home.openPin(pin),
    };
  });
  const played = (at: number | null) =>
    at === null
      ? t('home.playedRecently')
      : t('home.playedAgo', { when: homeAgo(at, now, locale) });
  const playTrack = async (entry: Extract<HomeListened, { kind: 'track' }>) => {
    home.notify(null);
    const source: RecordedSource = { kind: 'home', subject: 'quick', name: t('home.quick') };
    if (!(await player.play([entry.track], 0, source))) home.notify('songs.playFailed');
  };
  const online = (entry: HomeListened): RecentEntry => {
    if (entry.kind === 'list') {
      const actions = tileActions(entry.item ?? { list: entry.list });
      // `cover` 在收听记录归出的条目里是最近播放那首的封面
      const art =
        entry.cover || entry.list.kind === 'album' ? (
          <Cover src={entry.cover} size={56} />
        ) : (
          glyph('playlist')
        );
      return {
        key: `online:${entry.list.kind}:${entry.list.ref.platform}:${entry.list.ref.id}`,
        name: entry.list.title,
        titleMark:
          entry.list.kind === 'daily' ? undefined : (
            <FavoriteStarMark kind={entry.list.kind} target={entry.list.ref} />
          ),
        detail: played(entry.playedAt),
        art:
          entry.list.kind === 'playlist' && !entry.item ? (
            <ListArt list={entry.list} fallback={art} />
          ) : (
            art
          ),
        open: actions.onOpen,
        play: () => actions.onPlay?.(),
        menu: actions.onMenu,
        platform: listenedPlatform(entry),
        playedAt: entry.playedAt,
      };
    }
    const { track } = entry;
    const album = musicTrackLinks(track).album?.ref;
    const play = (): unknown => playTrack(entry);
    return {
      key: `online:track:${track.ref.platform}:${track.ref.id}`,
      name: track.title,
      titleMark: <FavoriteStarMark kind="track" target={track.ref} />,
      detail: played(entry.playedAt),
      art: <Cover src={track.artwork} size={56} />,
      open: album ? () => void objects.open(album) : play,
      play,
      menu: (at) => setTrackMenu({ at, tracks: [track], modal: true, play }),
      platform: track.ref.platform,
      playedAt: entry.playedAt,
    };
  };
  const recent = orderRecent<RecentEntry>(
    feed.statistics.recent.flatMap(({ album, playedAt }) => {
      if (pinnedAlbums.has(albumKeyOf(album))) return [];
      const key = homePinKey({ kind: 'album', subject: albumKeyOf(album) });
      return [
        {
          key,
          name: album.name,
          detail: played(playedAt),
          ...localAlbum(album, key),
          open: () => albumDetail.open(album),
          playedAt,
        },
      ];
    }),
    listened.status === 'ready' ? listened.items.map(online) : [],
  );
  entries.push(...recent.slice(0, Math.max(0, slots - entries.length)));
  const marks = useRowMarks(entries.flatMap(({ platform }) => (platform ? [platform] : [])));
  // 最近播放还在读：把余下的格子先占上，读到后原位换成真入口
  const pending =
    feedLoading(feed) || listened.status === 'loading' ? Math.max(0, slots - entries.length) : 0;
  const menuAt = (open: (at: TablePoint) => void) => (event: MouseEvent) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    open({ x: event.clientX || rect.left, y: event.clientY || rect.bottom });
  };
  return (
    <section aria-label={t('home.quick')} data-home-section="quick">
      {state.readFailed && (
        <PageNotice
          className={classes.notice}
          intent="error"
          action={{ label: t('album.retry'), run: home.pins.retry }}
        >
          {t('home.pinsReadFailed')}
        </PageNotice>
      )}
      {state.saveFailed && (
        <PageNotice className={classes.notice} intent="error">
          {t('home.pinsSaveFailed')}
        </PageNotice>
      )}
      <div className={styles.grid} style={{ '--quick-columns': String(columns) } as CSSProperties}>
        {entries.map(
          ({
            key,
            name,
            titleMark,
            detail,
            pin,
            art,
            platform,
            unavailable,
            open: openEntry,
            play,
            menu,
          }) => (
            <SettledHover
              key={key}
              className={styles.cell}
              data-home-item={key}
              data-press-menu={menu ? true : undefined}
              onContextMenu={menu && menuAt(menu)}
            >
              <button
                type="button"
                className={styles.open}
                data-press="parent"
                disabled={unavailable}
                data-tip={name}
                onClick={openEntry}
              >
                <span className={styles.art}>
                  {art}
                  {marks && platform && (
                    <span className={styles.mark}>
                      <PlatformBadge mark={marks(platform)} />
                    </span>
                  )}
                </span>
                <span className={styles.text}>
                  <Marked mark={titleMark}>
                    <span className={styles.name}>{name}</span>
                  </Marked>
                  <span className={styles.detail}>{detail}</span>
                </span>
              </button>
              <span className={styles.keys}>
                {pin && (
                  <span className={styles.pin}>
                    <Pin16Regular className={styles.mark} aria-hidden />
                    <span className={styles.unpin}>
                      <Tooltip content={t('home.unpin')} relationship="label">
                        <Button
                          appearance="subtle"
                          className={mergeClasses(viewControls.icon, classes.unpin)}
                          icon={<PinOff16Regular />}
                          aria-label={t('home.unpinItem', { name })}
                          onClick={() => home.pins.toggle(pin)}
                        />
                      </Tooltip>
                    </span>
                  </span>
                )}
                {play && (
                  <span className={styles.play}>
                    <Tooltip content={t('home.playItem', { name })} relationship="label">
                      <PrimaryPlayButton
                        shape="circular"
                        icon={<Play16Filled />}
                        disabled={busy}
                        onClick={play}
                      />
                    </Tooltip>
                  </span>
                )}
              </span>
            </SettledHover>
          ),
        )}
        {Array.from({ length: pending }, (_, index) => (
          <QuickSkeleton key={`skeleton:${index}`} />
        ))}
        <div className={styles.cell} data-home-item="shuffle">
          <button
            type="button"
            className={styles.open}
            data-press="parent"
            disabled={busy || !catalog.enabled}
            onClick={() => void home.shuffle()}
          >
            <span className={styles.glyph} aria-hidden>
              <ArrowShuffle20Regular />
            </span>
            <span className={styles.text}>
              <span className={styles.name}>{t('home.shuffle')}</span>
              <span className={styles.detail}>{t('home.shuffleDetail')}</span>
            </span>
          </button>
        </div>
        <button type="button" className={styles.manage} onClick={() => setOpen(true)}>
          {state.items.length > slots ? (
            <>
              <Pin16Regular aria-hidden />
              <span>{t('home.allPins', { count: state.items.length })}</span>
            </>
          ) : (
            <>
              <Add16Regular aria-hidden />
              <span>{t('home.addPin')}</span>
            </>
          )}
        </button>
      </div>
      <HomePinDialog open={open} onClose={() => setOpen(false)} />
      <OnlineObjectMenu menu={listMenu} onClose={closeMenu} onFailed={home.notify} />
      <HomeTrackMenu opened={trackMenu} onClose={() => setTrackMenu(null)} />
    </section>
  );
}
