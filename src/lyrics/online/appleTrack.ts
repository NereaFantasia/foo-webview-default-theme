import { compareTrack, DEFAULT_MINIMUM, levelRank } from './lyricsMatch.ts';
import { asList, asNumber, asText, field } from './lyricsHttp.ts';
import type { LyricsQuery } from './lyricsSource.ts';

/** 查 Apple 目录里的歌曲：`query` 是关键词，`code` 是 ISRC，只给其中一个 */
export interface AppleSongLookup {
  readonly kind: 'songs';
  readonly storefront: string;
  readonly language?: string;
  readonly query?: string;
  readonly code?: string;
}

/** 答 `{ items }`，每项有 `id`、`name`、`artists`、`albumName`、`durationMs` 与 `isrc`；查询失败时拒绝 */
export type AskAppleSongs = (input: AppleSongLookup, signal?: AbortSignal) => Promise<unknown>;

/** 依次查的地区：国区给中文名与原名，美区英文给英文名与罗马字，标签多半是其中一种写法 */
const PLACES: readonly Pick<AppleSongLookup, 'storefront' | 'language'>[] = [
  { storefront: 'cn' },
  { storefront: 'us', language: 'en' },
];
/** 最多再按几个 ISRC 查同一录音的其他发行 */
const CODE_LIMIT = 2;

/** 读出应答里的歌曲，缺 ID 的不要 */
export const appleSongs = (answer: unknown) =>
  asList(field(answer, 'items')).flatMap((item) => {
    const id = asText(field(item, 'id'));
    const artists = asList(field(item, 'artists')).map((artist) => asText(field(artist, 'name')));
    return id
      ? [
          {
            id,
            title: asText(field(item, 'name')),
            artists: artists.length ? artists : [asText(field(item, 'artistName'))],
            album: asText(field(item, 'albumName')),
            durationMs: asNumber(field(item, 'durationMs')),
            isrc: asText(field(item, 'isrc')),
            /** Apple 标明这首没有歌词 */
            silent: field(item, 'lyrics') === 'none',
            image: field(item, 'image'),
          },
        ]
      : [];
  });

/** 搜歌的关键词：曲名加第一位艺人 */
export const appleTerm = (query: LyricsQuery): string =>
  [query.title, query.artists[0]].filter(Boolean).join(' ');

/**
 * 找出这首歌在 Apple 目录里的曲目 ID，含同一录音的各次发行；没有认出时答空数组。
 * 查询失败时拒绝，不能当作没有
 */
export async function findAppleTrackIds(
  ask: AskAppleSongs,
  query: LyricsQuery,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  for (const place of PLACES) {
    const songs = appleSongs(
      await ask({ kind: 'songs', ...place, query: appleTerm(query) }, signal),
    );
    const same = songs.filter(
      (song) =>
        levelRank(compareTrack(query, { source: 'ttmlDb', ref: song.id, ...song }).level) <=
        levelRank(DEFAULT_MINIMUM),
    );
    if (same.length === 0) continue;
    const ids = new Set(same.map((song) => song.id));
    const codes = [...new Set(same.map((song) => song.isrc).filter(Boolean))].slice(0, CODE_LIMIT);
    for (const code of codes)
      for (const song of appleSongs(await ask({ kind: 'songs', ...place, code }, signal)))
        ids.add(song.id);
    return [...ids];
  }
  return [];
}
