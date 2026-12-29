import type { PlaylistTrackPartial, Track } from 'foo-webview-sdk';

export const UP_NEXT_FIELDS = [
  'handle',
  'path',
  'absolutePath',
  'subsong',
  'title',
  'artist',
  'artists',
  'album',
  'albumId',
  'albumArtist',
  'albumArtists',
  'duration',
  'rating',
] as const satisfies readonly (keyof Track)[];
export type UpNextTrack = Pick<Track, (typeof UP_NEXT_FIELDS)[number]>;
export const UP_NEXT_PAGE_SIZE = 200;

export interface UpNextRow {
  /** 列表、行号与句柄共同标识一次出现，列表改动后不复用过时的行 */
  readonly key: string;
  readonly row: number;
  /** 续播序列中的位置，从 0 起；循环回绕后仍连续递增 */
  readonly offset: number;
  readonly track: UpNextTrack;
}

export interface UpNextView {
  readonly list: { readonly guid: string; readonly index: number; readonly name: string } | null;
  /** 只保留已读缓存页；没有数据的位置仍按 total 占据滚动高度 */
  readonly rows: readonly UpNextRow[];
  /** 列出的曲目数：这一轮还剩的，循环列表也只算到末尾，不含回绕；`whole` 不为 null 时是整张列表 */
  readonly total: number;
  /** 来源列表的总行数，不随剩余曲目数缩小；减去 `total` 是第一行的行号 */
  readonly sourceCount: number;
  /** 新起点尚未确认时保留布局，旧行暂不接受命令 */
  readonly refreshing: boolean;
  readonly version: number;
  readonly failedPages: ReadonlySet<number>;
  /**
   * 推算不出下一首、改为列出整张列表时不为 null，这时第一行不是下一首。`playing` 是正在播放的那一行的行号，
   * 停止时，或正在播放的曲目不在这张列表里时，为 null
   */
  readonly whole: { readonly playing: number | null } | null;
}

export const EMPTY_UP_NEXT: UpNextView = {
  list: null,
  rows: [],
  total: 0,
  sourceCount: 0,
  refreshing: false,
  version: 0,
  failedPages: new Set(),
  whole: null,
};

export interface UpNextSource {
  readonly list: NonNullable<UpNextView['list']>;
  readonly count: number;
  readonly after: number;
  readonly total: number;
  /** 缺省为 null，含义同 `UpNextView.whole` */
  readonly whole?: UpNextView['whole'];
}

export function upNextTrackOf(track: PlaylistTrackPartial): UpNextTrack {
  return {
    handle: track.handle ?? '',
    path: track.path ?? '',
    absolutePath: track.absolutePath ?? '',
    subsong: track.subsong ?? 0,
    title: track.title ?? '',
    artist: track.artist ?? '',
    artists: track.artists ?? [],
    album: track.album ?? '',
    ...(track.albumId === undefined ? {} : { albumId: track.albumId }),
    albumArtist: track.albumArtist ?? '',
    albumArtists: track.albumArtists ?? [],
    duration: track.duration ?? 0,
    rating: track.rating ?? 0,
  };
}
