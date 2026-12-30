import type { MusicClient } from '../../playback/musicClient.ts';
import { MusicClientError } from '../../playback/musicClient.ts';
import type { MusicPlatform, MusicTrack } from '../../server/musicObjects.ts';
import type { MusicbrainzClient, MusicbrainzResult } from '../biography/identity/musicbrainzApi.ts';
import {
  albumQueries,
  isSameRelease,
  matchedCount,
  matchSongs,
  type CatalogSong,
  type LocalSong,
  type SongMatches,
} from './albumMatch.ts';

/** 能查专辑的来源，也是页面上的先后 */
export const ALBUM_SOURCES = ['wy', 'mb', 'tx'] as const;
export type AlbumSourceId = (typeof ALBUM_SOURCES)[number];

/** 搜到的一张专辑 */
export interface AlbumCandidate {
  readonly id: string;
  readonly title: string;
  /** 署名，几位艺人之间带来源给的连接符 */
  readonly artist: string;
  /** 署名里的各位艺人 */
  readonly artists: readonly string[];
  /** `YYYY-MM-DD`，也可能只有年或年月 */
  readonly date: string | null;
  readonly count: number | null;
  readonly cover: string | null;
  /** 搜索结果里另有同名、曲数相同而编号不同的发行；来源不分版本时省略 */
  readonly editions?: boolean;
}

/** 一张专辑的曲目与发行信息 */
export interface AlbumRecord extends AlbumCandidate {
  readonly songs: readonly CatalogSong[];
  readonly discs: number;
  readonly genres: readonly string[];
  readonly label: string | null;
  readonly catalog: string | null;
  readonly barcode: string | null;
}

export interface AlbumSource {
  /** 请求失败时拒绝，见 `AlbumSourceError` */
  search(text: string, signal: AbortSignal): Promise<readonly AlbumCandidate[]>;
  load(candidate: AlbumCandidate, signal: AbortSignal): Promise<AlbumRecord>;
  /** 曲目认出来之后才值得再问的流派；没有就不给 */
  genres?(record: AlbumRecord, signal: AbortSignal): Promise<readonly string[]>;
}

export type AlbumSourceFailure = 'offline' | 'sign-in' | 'not-installed';

export class AlbumSourceError extends Error {
  constructor(readonly reason: AlbumSourceFailure) {
    super('查找专辑失败');
  }
}

/** 一次搜索列出的专辑数 */
const SEARCHED = 10;
/** 逐首比对的候选数：排在后面的不再取曲目 */
const COMPARED = 3;
/** 专辑的曲目分页时最多取的页数 */
const PAGES = 4;

const SIGN_IN = new Set(['authentication', 'reauth-required', 'terms-required']);
const NOT_INSTALLED = new Set(['not-installed', 'not-configured']);

function platformFailure(error: unknown): unknown {
  if (!(error instanceof MusicClientError)) return error;
  if (SIGN_IN.has(error.code)) return new AlbumSourceError('sign-in');
  return new AlbumSourceError(NOT_INSTALLED.has(error.code) ? 'not-installed' : 'offline');
}

const songOf = (track: MusicTrack, at: number): CatalogSong => ({
  title: track.title,
  ...(track.aliases ? { aliases: track.aliases } : {}),
  durationMs: track.durationMs,
  number: track.trackNumber ?? at + 1,
});

/** 已安装的在线音乐模块 */
export function platformAlbums(
  client: Pick<MusicClient, 'search' | 'list' | 'about'>,
  platform: MusicPlatform,
): AlbumSource {
  const asked = <T>(request: Promise<T>) =>
    request.catch((error: unknown) => {
      throw platformFailure(error);
    });
  // 曲风按曲目给，取专辑里的这一首去问
  const samples = new Map<string, MusicTrack>();
  return {
    async search(text, signal) {
      const { items } = await asked(
        client.search({ platform, kind: 'album', query: text, cursor: null }, { signal }),
      );
      return items.slice(0, SEARCHED).map((album) => ({
        id: album.ref.id,
        title: album.title,
        artist: album.artists.map(({ name }) => name).join(' / '),
        artists: album.artists.map(({ name }) => name),
        date: album.releaseDate,
        count: album.trackCount,
        cover: album.artwork,
      }));
    },
    async load(candidate, signal) {
      const ref = { platform, id: candidate.id };
      const first = await asked(client.list({ kind: 'album', ref, cursor: null }, { signal }));
      const tracks = [...first.items];
      let cursor = first.nextCursor;
      for (let page = 1; cursor !== null && page < PAGES; page += 1) {
        const next = await asked(client.list({ kind: 'album', ref, cursor }, { signal }));
        tracks.push(...next.items);
        cursor = next.nextCursor;
      }
      const sample = tracks[1] ?? tracks[0];
      if (sample) samples.set(candidate.id, sample);
      return {
        ...candidate,
        date: first.owner.releaseDate ?? candidate.date,
        count: tracks.length,
        cover: first.owner.artwork ?? candidate.cover,
        songs: tracks.map(songOf),
        discs: Math.max(1, ...tracks.map((track) => track.disc ?? 1)),
        genres: [],
        label: first.about?.label ?? null,
        catalog: null,
        barcode: null,
      };
    },
    // QQ 音乐的流派只有「流行」「舞曲」两种，不用
    ...(platform === 'wy'
      ? {
          async genres(record: AlbumRecord, signal: AbortSignal) {
            const sample = samples.get(record.id);
            if (!sample) return [];
            // 问不到曲风不影响其余字段
            const about = await client.about(sample.ref, { signal }).catch(() => null);
            return about?.genres ?? [];
          },
        }
      : {}),
  };
}

type Json = Readonly<Record<string, unknown>>;

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const rows = (value: unknown): readonly Json[] =>
  Array.isArray(value) ? value.filter(isJson) : [];
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

function release(raw: Json): AlbumCandidate | null {
  const [id, title] = [text(raw.id), text(raw.title)];
  if (!id || !title) return null;
  const credits = rows(raw['artist-credit']);
  const artist = credits
    .map(
      (credit) =>
        `${text(credit.name) ?? ''}${typeof credit.joinphrase === 'string' ? credit.joinphrase : ''}`,
    )
    .join('');
  const media = rows(raw.media).map((disc) => count(disc['track-count']) ?? 0);
  const art = raw['cover-art-archive'];
  return {
    id,
    title,
    artist,
    artists: credits.flatMap((credit) => text(credit.name) ?? []),
    date: text(raw.date),
    count: count(raw['track-count']) ?? media.reduce((sum, value) => sum + value, 0),
    cover:
      isJson(art) && art.front === true
        ? `https://coverartarchive.org/release/${id}/front-250`
        : null,
  };
}

/** MusicBrainz 用 `[none]` 标明确实没有编号 */
const catalogOf = (raw: Json): string | null =>
  rows(raw['label-info'])
    .map((info) => text(info['catalog-number']))
    .find((code) => code !== null && code !== '[none]') ?? null;

/** MusicBrainz 整站过载时，随机一部分请求答 503，重问几次就能取到；间隔由客户端的队列守着 */
const BUSY_RETRIES = 5;
const isBusy = (answer: MusicbrainzResult) =>
  answer.kind === 'failed' && answer.problem === 'rateLimited';

/** MusicBrainz 的发行；请求经客户端的全局队列，每秒一次 */
export function musicbrainzAlbums(client: MusicbrainzClient): AlbumSource {
  async function ask(
    path: string,
    params: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<Extract<MusicbrainzResult, { kind: 'data' }>['data']> {
    const request = () => client.request(path, params, () => !signal.aborted);
    let answer = await request();
    for (let left = BUSY_RETRIES; left > 0 && isBusy(answer); left -= 1) answer = await request();
    signal.throwIfAborted();
    if (answer.kind === 'data') return answer.data;
    if (answer.kind === 'missing') return {};
    throw new AlbumSourceError('offline');
  }
  return {
    async search(query, signal) {
      const data = await ask('release', { query, dismax: 'true', limit: String(SEARCHED) }, signal);
      const found = rows(data.releases);
      const sameAlbum = (raw: Json) => `${text(raw.title)?.toLowerCase()}\0${raw['track-count']}`;
      const editions = (raw: Json) => {
        const others = found.filter((other) => sameAlbum(other) === sameAlbum(raw));
        return new Set(others.flatMap((other) => catalogOf(other) ?? [])).size > 1;
      };
      // 同一张专辑常另有一份没有编号的网络发行，有编号的排在前面
      const [coded, plain] = [found.filter(catalogOf), found.filter((raw) => !catalogOf(raw))];
      return [...coded, ...plain].flatMap((raw) => {
        const candidate = release(raw);
        return candidate ? [{ ...candidate, editions: editions(raw) }] : [];
      });
    },
    async load(candidate, signal) {
      const raw = await ask(
        `release/${candidate.id}`,
        { inc: 'recordings+labels+artist-credits' },
        signal,
      );
      const media = rows(raw.media);
      const songs = media.flatMap((disc) =>
        rows(disc.tracks).map((track, at): CatalogSong => ({
          title: text(track.title) ?? '',
          durationMs: count(track.length),
          number: count(track.position) ?? at + 1,
        })),
      );
      const labels = rows(raw['label-info']);
      const label = labels.flatMap((info) =>
        isJson(info.label) ? (text(info.label.name) ?? []) : [],
      );
      return {
        ...candidate,
        ...release(raw),
        count: songs.length,
        songs,
        discs: Math.max(1, media.length),
        genres: [],
        label: label[0] ?? null,
        catalog: catalogOf(raw),
        barcode: text(raw.barcode),
      };
    },
  };
}

export interface FoundAlbum {
  readonly record: AlbumRecord;
  readonly matches: SongMatches;
  readonly matched: number;
}

/** 取一张候选的曲目，与媒体库的逐首比对 */
export async function compareAlbum(
  source: AlbumSource,
  candidate: AlbumCandidate,
  local: readonly LocalSong[],
  signal: AbortSignal,
): Promise<FoundAlbum> {
  const record = await source.load(candidate, signal);
  const matches = matchSongs(local, record.songs);
  return { record, matches, matched: matchedCount(matches) };
}

/** 补上流派：只问认定的那一张 */
export async function withGenres(
  source: AlbumSource,
  found: FoundAlbum,
  signal: AbortSignal,
): Promise<FoundAlbum> {
  const genres = await source.genres?.(found.record, signal);
  return genres?.length ? { ...found, record: { ...found.record, genres } } : found;
}

/**
 * 在一个来源里认出这张专辑：按搜索词依次查，曲数不少于媒体库的候选先比。全部曲目都有对应时就停，
 * 否则取对应最多的一张；都不像时答 null
 */
export async function findAlbum(
  source: AlbumSource,
  album: { readonly title: string; readonly artist: string; readonly songs: readonly LocalSong[] },
  signal: AbortSignal,
): Promise<FoundAlbum | null> {
  const compared = new Set<string>();
  let best: FoundAlbum | null = null;
  for (const query of albumQueries(album.title, album.artist)) {
    const found = (await source.search(query, signal)).filter(({ id }) => !compared.has(id));
    const total = album.songs.length;
    const far = (candidate: AlbumCandidate) =>
      candidate.count === null
        ? 1
        : candidate.count === total
          ? 0
          : candidate.count > total
            ? 1
            : 2;
    const likely = found.sort((a, b) => far(a) - far(b)).slice(0, COMPARED);
    for (const candidate of likely) {
      compared.add(candidate.id);
      const result = await compareAlbum(source, candidate, album.songs, signal);
      if (!isSameRelease(album.songs, result.record.songs, result.matches)) continue;
      if (result.matched === total) return withGenres(source, result, signal);
      if (!best || result.matched > best.matched) best = result;
    }
    if (best) return withGenres(source, best, signal);
  }
  return null;
}
