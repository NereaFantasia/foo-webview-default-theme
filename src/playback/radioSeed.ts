import type { Track } from 'foo-webview-sdk';
import { MUSIC_PLATFORMS, type MusicPlatform, type MusicTrack } from '../server/musicObjects.ts';
import {
  statusSource,
  type MusicSearchRequest,
  type MusicSearchResult,
} from '../server/musicProtocol.ts';
import { sameSong, sameTrack } from '../track/sameRecording.ts';
import type { MusicStatusRead } from './musicStatus.ts';
import { onlineInfoOf } from './onlineTracks.ts';
import { preferredFirst } from './preferredPlatform.ts';

/** `MusicClient` 的搜索，只搜曲目 */
export interface SeedSearch {
  search(input: MusicSearchRequest & { readonly kind: 'track' }): Promise<MusicSearchResult>;
}

/** 要开电台的那首曲目 */
export interface StationSeed {
  /** 交给 fb2k 的路径；还没交给 fb2k 的在线曲目（搜索结果、在线列表里的行）为 null */
  readonly path: string | null;
  /** 在线曲目；媒体库曲目为 null */
  readonly track: MusicTrack | null;
  readonly title: string;
  readonly artist: string;
  /** 秒；不知道时为 null */
  readonly duration: number | null;
}

export function onlineSeed(track: MusicTrack, path: string | null = null): StationSeed {
  return {
    path,
    track,
    title: track.title,
    artist: track.artists.map((artist) => artist.name).join(' / '),
    duration: track.durationMs === null ? null : track.durationMs / 1000,
  };
}

/** fb2k 里的一首曲目作种子：在线曲目按记下的信息，媒体库曲目按曲名、艺人与时长；曲名不明时为 null */
export function trackSeed(
  source: Partial<Pick<Track, 'path' | 'title' | 'artist' | 'duration'>> | null | undefined,
  online: ReadonlyMap<string, MusicTrack | null>,
): StationSeed | null {
  if (!source?.path) return null;
  // 先查展示信息：音频流里没有标题标签的在线曲目，宿主报的标题是空串
  const track = onlineInfoOf(source.path, online);
  if (track) return onlineSeed(track, source.path);
  if (!source.title) return null;
  const { path, title, artist = '', duration = null } = source;
  return { path, track: null, title, artist, duration };
}

/** 能开种子电台的平台，都按 `MUSIC_PLATFORMS` 的次序：`ready` 已登录、能取相似歌曲；`declared` 能取相似歌曲但可能没登录 */
export interface StationPlatforms {
  readonly ready: readonly MusicPlatform[];
  readonly declared: readonly MusicPlatform[];
}

export function stationPlatforms(read: MusicStatusRead): StationPlatforms {
  if (read.status !== 'ready') return { ready: [], declared: [] };
  const declared = MUSIC_PLATFORMS.filter(
    (platform) =>
      read.music.platforms.includes(platform) &&
      statusSource(read.music, platform)?.capabilities.personal?.includes('similar'),
  );
  return {
    ready: declared.filter((platform) => statusSource(read.music, platform)?.account),
    declared,
  };
}

/** 给 `seed` 开电台时依次尝试的平台：在线曲目自己的平台，首选平台，其余按 `platforms` 的次序 */
export function stationOrder(
  platforms: readonly MusicPlatform[],
  seed: StationSeed,
  preferred: MusicPlatform | null,
): readonly MusicPlatform[] {
  const itself = (platform: MusicPlatform) => platform;
  const rest = preferredFirst(platforms, preferred, itself);
  return preferredFirst(rest, seed.track?.ref.platform ?? null, itself);
}

/**
 * 种子在 `platform` 上对应的曲目：同一平台的在线曲目就是它本身，其余按曲名与艺人搜，按同曲判定挑出那首；
 * 找不到时为 null，搜索失败时拒绝
 */
export async function findSeed(
  client: SeedSearch,
  platform: MusicPlatform,
  seed: StationSeed,
): Promise<MusicTrack | null> {
  const { track, title, artist } = seed;
  if (track?.ref.platform === platform) return track;
  // 几位艺人一起搜时，各平台对客串艺人的写法不同，容易搜不到
  const query = `${title} ${track?.artists[0]?.name ?? artist}`.trim();
  const found = await client.search({ platform, kind: 'track', query, cursor: null });
  const local = { title, artist, duration: seed.duration ?? undefined };
  const same = (item: MusicTrack) => (track ? sameTrack(track, item) : sameSong(local, item));
  return found.items.find(same) ?? null;
}
