import { atom } from 'jotai/vanilla';
import type { Store } from '../../src/kit/store.ts';
import {
  startAccountFavorites,
  type AccountFavoritesService,
} from '../../src/playback/accountFavorites.ts';
import { startAppleMusic } from '../../src/playback/appleMusic.ts';
import type { MusicComponentsState } from '../../src/playback/musicComponents.ts';
import { MusicClientError, type MusicClient } from '../../src/playback/musicClient.ts';
import type { MusicStatusRead } from '../../src/playback/musicStatus.ts';
import { MUSIC_DISCOVER_AREAS } from '../../src/server/musicDiscover.ts';
import { FAVORITE_KINDS, type FavoriteKind } from '../../src/server/musicFavorites.ts';
import {
  MUSIC_QUALITIES,
  type MusicAlbum,
  type MusicArtist,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicRef,
  type MusicTrack,
} from '../../src/server/musicObjects.ts';
import {
  MUSIC_LIST_KINDS,
  MUSIC_SEARCH_KINDS,
  type MusicAlbumAbout,
  type MusicStatusSource,
} from '../../src/server/musicProtocol.ts';
import type { MusicSourceAccount, MusicSourceCapabilities } from '../../src/server/musicSource.ts';

const NCM: MusicSourceCapabilities = {
  search: MUSIC_SEARCH_KINDS,
  tracks: true,
  lists: MUSIC_LIST_KINDS,
  artistAlbums: true,
  discover: ['banners', 'charts', 'playlists', 'new-tracks', 'new-albums'],
  discoverAreas: MUSIC_DISCOVER_AREAS,
  login: true,
  qualities: MUSIC_QUALITIES,
  playReports: true,
  download: true,
};

const LX: MusicSourceCapabilities = {
  search: ['track'],
  tracks: false,
  lists: [],
  artistAlbums: false,
  discover: [],
  discoverAreas: [],
  login: false,
  qualities: MUSIC_QUALITIES,
};

/** 后端状态里各平台的一项：网易云由 NCM 提供、什么都能做，其余平台由 lxserver 提供、只能搜曲目与取地址 */
export function musicStatusSources(
  platforms: readonly MusicPlatform[],
  account: MusicSourceAccount | null = null,
): MusicStatusSource[] {
  return platforms.map((platform) =>
    platform === 'wy'
      ? { platform, module: 'ncm', capabilities: NCM, account }
      : { platform, module: 'lxserver', capabilities: LX, account: null },
  );
}

/** 后端读到的状态，只有 `sources` 里的平台 */
export function musicStatusRead(sources: readonly MusicStatusSource[]): MusicStatusRead {
  return {
    status: 'ready',
    music: {
      platforms: sources.map((source) => source.platform),
      sources,
      ncm: 'loaded',
      lx: 'unconfigured',
      lxServer: null,
      lxHosted: false,
      unblock: false,
    },
  };
}

type AccountFavoritesClient = Pick<
  MusicClient,
  'accountFavorites' | 'savedAccountFavorites' | 'accountFavoriteKeys' | 'setAccountFavorite'
>;

/**
 * 账号收藏服务。缺省的状态里网易云没登录，收藏都保存到本地收藏；后端没有存档，没给的其他客户端方法答不支持
 */
export function startTestAccountFavorites(
  store: Store,
  sources: readonly MusicStatusSource[] = musicStatusSources(['wy']),
  client: Partial<AccountFavoritesClient> = {},
  onSaved?: (kind: FavoriteKind, ref: MusicRef) => void,
): AccountFavoritesService {
  const unsupported = () => Promise.reject(new MusicClientError('unsupported'));
  return startAccountFavorites(store, {
    client: {
      accountFavorites: unsupported,
      savedAccountFavorites: () => Promise.resolve(null),
      accountFavoriteKeys: unsupported,
      setAccountFavorite: unsupported,
      ...client,
    },
    status: { state: atom(musicStatusRead(sources)) },
    ...(onSaved ? { onSaved } : {}),
  });
}

/** Apple 账号登录着、四类收藏都能写回时，后端状态里的那一项 */
export function appleStatusSources(): MusicStatusSource[] {
  return [
    {
      platform: 'am',
      module: 'apple',
      capabilities: { ...LX, login: true, favoriteWrites: FAVORITE_KINDS },
      account: { nickname: '听众', vip: false },
    },
  ];
}

/**
 * 装了模块、登录着的 Apple Music 服务。`added` 是资料库里已有的目录 ID，添加与删除的参数记在 `writes`，
 * 其中 `refused` 里的 ID 写失败
 */
export function startTestAppleMusic(
  store: Store,
  added: readonly string[] = [],
  refused: readonly string[] = [],
) {
  const writes: object[] = [];
  const profile = { storefront: 'cn', name: '听众', avatar: null, subscribed: true };
  const apple: MusicClient['apple'] = async (operation, input, read) => {
    if (operation === 'library-set') {
      writes.push(input);
      if ('id' in input && refused.includes(String(input.id)))
        throw new MusicClientError('timeout');
    }
    const value = read(
      operation === 'account'
        ? { state: 'signed-in', profile }
        : operation === 'library-state'
          ? { added }
          : {},
    );
    if (value === null) throw new MusicClientError('invalid-response');
    return value;
  };
  const installed: MusicComponentsState = {
    status: 'ready',
    components: [
      {
        name: 'apple',
        package: null,
        phase: 'installed',
        received: 0,
        failure: null,
        installed: null,
        update: null,
      },
    ],
  };
  const service = startAppleMusic(store, {
    client: { apple },
    components: { state: atom(installed), refresh: () => {} },
    port: atom<number | null>(1),
  });
  service.refresh();
  return { service, writes };
}

/** 网易云的一首在线曲目；只给要改的字段。 */
export function musicTrack(id: string, patch: Partial<MusicTrack> = {}): MusicTrack {
  return {
    ref: { platform: 'wy', id },
    title: `曲目 ${id}`,
    subtitle: null,
    artists: [{ ref: { platform: 'wy', id: `a${id}` }, name: 'Nujabes' }],
    album: { ref: { platform: 'wy', id: `b${id}` }, title: 'Modal Soul' },
    durationMs: 240000,
    artwork: null,
    qualities: ['128k', '320k'],
    access: 'free',
    ...patch,
  };
}

export function musicAlbum(id: string, patch: Partial<MusicAlbum> = {}): MusicAlbum {
  return {
    ref: { platform: 'wy', id },
    title: `专辑 ${id}`,
    artists: [{ ref: { platform: 'wy', id: 'a1' }, name: 'Nujabes' }],
    artwork: null,
    releaseDate: '2005-11-11',
    trackCount: 14,
    kind: 'album',
    ...patch,
  };
}

/** 专辑详情附带的资料，每一组缺省为空 */
export function musicAlbumAbout(patch: Partial<MusicAlbumAbout> = {}): MusicAlbumAbout {
  return {
    description: null,
    summary: null,
    genre: null,
    copyright: null,
    versions: [],
    more: [],
    similar: [],
    playlists: [],
    videos: [],
    ...patch,
  };
}

export function musicArtist(id: string, patch: Partial<MusicArtist> = {}): MusicArtist {
  return {
    ref: { platform: 'wy', id },
    name: `艺人 ${id}`,
    avatar: null,
    albumCount: 3,
    trackCount: 40,
    ...patch,
  };
}

export function musicPlaylist(id: string, patch: Partial<MusicPlaylist> = {}): MusicPlaylist {
  return {
    ref: { platform: 'wy', id },
    title: `歌单 ${id}`,
    cover: null,
    trackCount: 24,
    kind: 'playlist',
    description: null,
    playCount: null,
    updateNote: null,
    ...patch,
  };
}
