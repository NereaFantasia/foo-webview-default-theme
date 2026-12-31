import type { AccountFavoritesClient } from '../../src/playback/accountFavoritesClient.ts';
import { readAccountFavoriteList } from '../../src/server/musicFavorites.ts';
import type { MusicSourceCapabilities } from '../../src/server/musicSource.ts';
import { musicPlaylist } from './music.ts';

/** 试验页里登录着的网易云账号：自建歌单存在页面里，写入记进日志。歌单「日语」里已有曲目 1000 */
export const ONLINE_ACCOUNT_CAPABILITIES: Partial<MusicSourceCapabilities> = {
  favorites: ['playlist'],
  favoriteWrites: ['track'],
  playlists: { nameLimit: 40 },
};

export function onlineAccount(
  log: (entry: object) => void,
): Omit<AccountFavoritesClient, 'savedAccountFavorites'> {
  const lists = new Map([
    ['4000', { title: '工作专注', tracks: new Set<string>() }],
    ['4001', { title: '日语', tracks: new Set(['1000']) }],
  ]);
  const own = () => [...lists].map(([id, { title }]) => musicPlaylist(id, { title }));
  return {
    async accountFavorites(input) {
      const items = own().map((item) => ({
        kind: 'playlist',
        item,
        addedAt: null,
        created: true,
      }));
      const list = { items, nextCursor: null, total: items.length };
      const read = readAccountFavoriteList(list, input.kind);
      if (!read) throw new Error('只有歌单');
      return read;
    },
    async accountFavoriteKeys() {
      const ids = [...lists.keys()];
      return { track: [], album: [], artist: [], playlist: [], created: ids, editable: ids };
    },
    async setAccountFavorite(_platform, input) {
      log({ kind: 'account-favorite', detail: input });
    },
    async writeAccountPlaylist(_platform, input) {
      log({ kind: 'account-playlist', detail: input });
      if (input.op === 'create') {
        const id = String(4100 + lists.size);
        lists.set(id, { title: input.name, tracks: new Set() });
        return { changed: [], created: musicPlaylist(id, { title: input.name, trackCount: 0 }) };
      }
      const held = lists.get(input.id)?.tracks ?? new Set();
      if (input.op === 'delete') {
        lists.delete(input.id);
        return { changed: [] };
      }
      if (input.op === 'remove') {
        for (const id of input.tracks) held.delete(id);
        return { changed: input.tracks };
      }
      const changed = input.tracks.filter((id) => !held.has(id));
      for (const id of changed) held.add(id);
      return { changed };
    },
  };
}
