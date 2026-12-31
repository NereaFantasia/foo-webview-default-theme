import type { BackendRequestOptions } from '../server/backendConnection.ts';
import {
  readAccountFavoriteKeys,
  readAccountFavoriteList,
  readAccountFavoriteSnapshot,
  type AccountFavoriteKeys,
  type AccountFavoriteList,
  type AccountFavoriteSnapshot,
  type AccountFavoriteWrite,
  type AccountPlaylistWrite,
  type AccountPlaylistWritten,
  type FavoriteKind,
  type AccountFavoriteListRequest,
  readAccountPlaylistWritten,
} from '../server/musicFavorites.ts';
import { isRecord, type MusicPlatform } from '../server/musicObjects.ts';

/** 向本地后端发一次请求并核对答复，失败时抛出 `MusicClientError` */
type MusicRequest = <T>(
  path: string,
  input: unknown,
  read: (data: unknown) => T | null,
  options?: BackendRequestOptions,
) => Promise<T>;

const readEmpty = (data: unknown) =>
  isRecord(data) && Object.keys(data).length === 0 ? true : null;

/** 平台账号的收藏、云端媒体库与自己建的歌单 */
export interface AccountFavoritesClient {
  /** 平台账号里一类收藏的一页；带 `library` 时是云端媒体库的一页 */
  accountFavorites<K extends FavoriteKind>(
    input: AccountFavoriteListRequest & { readonly platform: MusicPlatform; readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<AccountFavoriteList<K>>;
  /** 后端存下的这一类账号收藏，`library` 为真时是云端媒体库；没有存档、存档属于别的账号或没登录时为 null */
  savedAccountFavorites<K extends FavoriteKind>(
    platform: MusicPlatform,
    kind: K,
    library: boolean,
    options?: BackendRequestOptions,
  ): Promise<AccountFavoriteSnapshot<K> | null>;
  /** 平台账号里各类收藏了的对象 ID */
  accountFavoriteKeys(
    platform: MusicPlatform,
    options?: BackendRequestOptions,
  ): Promise<AccountFavoriteKeys>;
  /** 在平台账号里收藏或取消一项 */
  setAccountFavorite(
    platform: MusicPlatform,
    input: AccountFavoriteWrite,
    options?: BackendRequestOptions,
  ): Promise<void>;
  /** 写平台账号自己建的歌单 */
  writeAccountPlaylist(
    platform: MusicPlatform,
    input: AccountPlaylistWrite,
    options?: BackendRequestOptions,
  ): Promise<AccountPlaylistWritten>;
}

export const accountFavoritesClient = (request: MusicRequest): AccountFavoritesClient => ({
  accountFavorites(input, options) {
    const expected = {
      platform: input.platform,
      kind: input.kind,
      cursor: input.cursor,
      ...(input.library ? { library: true } : {}),
    };
    return request(
      '/music/account-favorites',
      expected,
      (data) => readAccountFavoriteList(data, input.kind),
      options,
    );
  },
  async savedAccountFavorites(platform, kind, library, options) {
    const { saved } = await request(
      '/music/account-favorites-saved',
      { platform, kind, ...(library ? { library } : {}) },
      (data) => {
        if (data === null) return { saved: null };
        const snapshot = readAccountFavoriteSnapshot(data, kind);
        return snapshot && { saved: snapshot };
      },
      options,
    );
    return saved;
  },
  accountFavoriteKeys: (platform, options) =>
    request('/music/account-favorite-keys', { platform }, readAccountFavoriteKeys, options),
  async setAccountFavorite(platform, input, options) {
    await request('/music/account-favorite-set', { platform, ...input }, readEmpty, options);
  },
  writeAccountPlaylist: (platform, input, options) =>
    request(
      '/music/account-playlist-write',
      { platform, ...input },
      readAccountPlaylistWritten,
      options,
    ),
});
