import { atom } from 'jotai/vanilla';
import { fb } from 'foo-webview-sdk/bridge';
import type { MessageKey } from '../i18n/en.ts';
import {
  albumGroupsAtom,
  albumKeyOf,
  builtinAlbumKeyOf,
  resolveAlbumKey,
  trackAlbumArtistOf,
  trackPathOf,
  type AlbumKey,
} from '../host/libraryContract.ts';
import { albumsAtom } from '../library/albums.ts';
import { libraryTracksAtom } from '../library/libraryTracks.ts';
import { readRecentListens } from '../playback/listenHistory.ts';
import { playlistsAtom } from '../playback/playlists.ts';
import { historyAtom } from '../nav/navHistory.ts';
import { exclusive, PLAY_LIMIT } from '../playback/libraryView.ts';
import { createQueryAutoplaylist, playByQuery } from '../library/libraryQueryFill.ts';
import { startChannelQuery } from '../library/home/channelQuery.ts';
import { loadHiddenTemplates } from '../library/home/homeChannelTemplates.ts';
import { CHANNEL_SORT_PATTERNS, startHomeChannels } from '../library/home/homeChannels.ts';
import { startHomeFeed } from '../library/home/homeFeed.ts';
import { startHomeOnline, type HomeOnlineDeps } from '../library/home/homeOnline.ts';
import { startHomeOverview } from '../library/home/homeOverview.ts';
import { startHomeRecent } from '../library/home/homeRecent.ts';
import { HOME_LISTENS_READ } from '../library/home/homeListened.ts';
import { homePinKey, startHomePins, type HomePin } from '../library/home/homePins.ts';
import { loadHomeSections } from '../library/home/homeSections.ts';
import { lastListened } from '../library/home/homeSeed.ts';
import { homeGemQuery } from '../library/home/homeModel.ts';
import type { HomeServices } from '../library/home/homeContext.ts';
import type { AppServices } from './services.ts';

/** 匹配播放过的曲目的查询 */
const PLAYED_QUERY = '%play_count% GREATER 0';

export function startHomeIntegration(
  services: Pick<
    AppServices,
    | 'store'
    | 'albums'
    | 'trackActions'
    | 'albumList'
    | 'albumDetail'
    | 'playlistPlaces'
    | 'playbackSource'
    | 'history'
    | 'songs'
    | 'rightCard'
    | 'configWriter'
    | 'backend'
  >,
  /** 在线音乐的请求入口与状态，供首页的在线行使用 */
  music: Omit<HomeOnlineDeps, 'now'>,
): HomeServices {
  const { store, albums, trackActions, albumList, playbackSource, history, songs } = services;
  const { card } = services.rightCard;
  loadHomeSections(store);
  loadHiddenTemplates(store);
  const feed = startHomeFeed(store, albumList.tracks, albumList.stats, fb);
  const recent = startHomeRecent(store);
  const overview = startHomeOverview(store);
  const online = startHomeOnline(store, {
    ...music,
    listens: (signal) =>
      readRecentListens(services.backend, { limit: HOME_LISTENS_READ, online: true }, { signal }),
    lastListened: (signal) =>
      lastListened(
        store,
        {
          feed: feed.state,
          client: music.client,
          lastEntry: async (abort) =>
            (await readRecentListens(services.backend, { limit: 1 }, { signal: abort }))[0],
        },
        signal,
      ),
  });
  const pins = startHomePins(store);
  const channels = startHomeChannels(store, undefined, services.configWriter);
  const pinChoices = atom<readonly HomePin[]>((get) => {
    const catalog = get(albumsAtom);
    const lists = get(playlistsAtom);
    const saved = get(channels.state);
    return [
      ...(catalog.status === 'ready'
        ? catalog.albums.map((album): HomePin => ({
            kind: 'album',
            subject: builtinAlbumKeyOf(album),
            name: album.name,
          }))
        : []),
      ...(lists.status === 'connected' && !lists.readFailed
        ? lists.items.map((list): HomePin => ({
            kind: 'playlist',
            subject: list.guid,
            name: list.name,
          }))
        : []),
      ...(saved.status === 'ready'
        ? saved.items.map((channel): HomePin => ({
            kind: 'channel',
            subject: channel.id,
            name: channel.name,
          }))
        : []),
    ];
  });
  const notice = atom<MessageKey | null>(null);
  const busy = atom(false);
  const editing = atom((get) => get(card.view).lent);
  const stopEditing = store.sub(historyAtom, () => {
    if (store.get(editing) && store.get(historyAtom).place.id !== 'home') card.lend(false);
  });
  let disposed = false;

  async function run(action: (current: () => boolean) => Promise<boolean>) {
    if (disposed || store.get(busy)) return false;
    store.set(busy, true);
    store.set(notice, null);
    const entry = store.get(historyAtom).entry;
    const current = () => !disposed && store.get(historyAtom).entry === entry;
    try {
      const ok = await action(current);
      if (!disposed && !ok) store.set(notice, 'home.commandFailed');
      return ok;
    } catch {
      if (!disposed) store.set(notice, 'home.commandFailed');
      return false;
    } finally {
      if (!disposed) store.set(busy, false);
    }
  }

  return {
    feed,
    recent,
    overview,
    online,
    pins,
    pinChoices,
    channels,
    notice,
    notify: (message) => {
      if (!disposed) store.set(notice, message);
    },
    busy,
    editing,
    edit: card.lend,
    createQuery: (limit) => startChannelQuery(store, limit),
    playChannel: (channel, start) =>
      run((current) =>
        trackActions.playWith(
          () =>
            playByQuery(
              fb,
              {
                query: channel.query,
                sort: CHANNEL_SORT_PATTERNS[channel.sort],
                descending: false,
              },
              start ?? 'shuffle',
              current,
            ),
          { kind: 'songs', subject: channel.query, name: channel.name },
        ),
      ),
    playAlbum: (album) => run(() => albums.actions.play(album)),
    playGem: (track, mode) =>
      run(() =>
        trackActions.playPaths([trackPathOf(track)], 0, {
          kind: 'songs',
          subject: homeGemQuery(mode),
          name: '',
        }),
      ),
    playTop: (tracks, index) =>
      run(() =>
        trackActions.playPaths(tracks.map(trackPathOf), index, {
          kind: 'songs',
          subject: PLAYED_QUERY,
          name: '',
        }),
      ),
    playArtist: (name) =>
      run(async () => {
        const paths = [...store.get(libraryTracksAtom).byAlbum.values()].flatMap((tracks) =>
          tracks.filter((track) => trackAlbumArtistOf(track).trim() === name).map(trackPathOf),
        );
        return (
          paths.length > 0 &&
          trackActions.playPaths(paths.slice(0, PLAY_LIMIT), 0, {
            kind: 'artist',
            subject: name,
            name,
          })
        );
      }),
    shuffle: () =>
      run(async (current) => {
        const ok = await exclusive(store, () =>
          playByQuery(fb, { query: 'ALL', sort: '', descending: false }, 'shuffle', current),
        );
        if (ok === true && !disposed)
          playbackSource.record({ kind: 'songs', subject: 'ALL', name: '' });
        return ok === true;
      }),
    createAutoplaylist: (channel) =>
      run((current) =>
        createQueryAutoplaylist(
          fb,
          channel.name,
          {
            query: channel.query,
            sort: CHANNEL_SORT_PATTERNS[channel.sort],
          },
          current,
        ),
      ),
    openGems(mode) {
      history.navigate({ id: 'songs' });
      songs.filter.clear();
      songs.filter.setQuery({ mode: 'advanced', text: '', advancedText: homeGemQuery(mode) });
      songs.rows.flush();
    },
    openArtists: () => history.navigate({ id: 'artists' }),
    openMostPlayed() {
      history.navigate({ id: 'songs' });
      songs.filter.clear();
      songs.filter.setQuery({ mode: 'advanced', text: '', advancedText: PLAYED_QUERY });
      songs.prefs.setSort({ column: 'playCount', descending: true });
      songs.rows.flush();
    },
    openChannel: (channel) => history.navigate({ id: 'channel', subject: channel.id }),
    openPin(pin) {
      if (pin.kind === 'album') {
        // 固定时记的是宿主规则的键，经分组表换成当前清单的键
        const key = resolveAlbumKey(pin.subject as AlbumKey, store.get(albumGroupsAtom));
        const album = store.get(albumsAtom).albums.find((item) => albumKeyOf(item) === key);
        if (album) services.albumDetail.open(album);
        return;
      }
      if (!store.get(pinChoices).some((item) => homePinKey(item) === homePinKey(pin))) return;
      if (pin.kind === 'playlist') services.playlistPlaces.open(pin.subject);
      else history.navigate({ id: 'channel', subject: pin.subject });
    },
    dispose() {
      disposed = true;
      stopEditing();
      card.lend(false);
      feed.dispose();
      recent.dispose();
      overview.dispose();
      online.dispose();
      channels.dispose();
    },
  };
}
