import type { MusicPlatform } from '../../src/server/musicObjects.ts';
import type { MusicSearchItems, MusicSearchKind } from '../../src/server/musicProtocol.ts';
import { musicAlbum, musicArtist, musicPlaylist, musicTrack } from './music.ts';

// 在线结果试验页（OnlineHarness.tsx）各平台搜索与艺人专辑的固定答复

/** 1×1 的透明 PNG，当二维码 */
export const QR_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export const DATA: { readonly [K in MusicSearchKind]: readonly MusicSearchItems[K][] } = {
  track: Array.from({ length: 45 }, (_, index) =>
    musicTrack(String(1000 + index), {
      title: `Track ${String(index + 1).padStart(2, '0')}`,
      access: index === 1 ? 'vip' : index === 2 ? 'unavailable' : 'free',
      qualities: index % 3 === 0 ? ['128k', '320k', 'flac'] : ['128k', '320k'],
    }),
  ),
  album: Array.from({ length: 12 }, (_, index) => musicAlbum(String(2000 + index))),
  artist: [
    musicArtist('3000', { name: 'Nujabes' }),
    ...Array.from({ length: 11 }, (_, index) => musicArtist(String(3001 + index))),
  ],
  playlist: Array.from({ length: 9 }, (_, index) => musicPlaylist(String(4000 + index))),
  mv: Array.from({ length: 3 }, (_, index) =>
    musicTrack(`mv_${7000 + index}`, { title: `MV ${index + 1}`, album: null, access: null }),
  ),
};

/** `tracks=many` 时的曲目：300 首，音质与 DATA 一样每隔两首一首无损 */
export const MANY_TRACKS = Array.from({ length: 300 }, (_, index) =>
  musicTrack(String(10000 + index), {
    title: `Track ${String(index + 1).padStart(3, '0')}`,
    qualities: index % 3 === 0 ? ['128k', '320k', 'flac'] : ['128k', '320k'],
  }),
);

/** 哔哩哔哩的搜索结果：曲目都是视频，歌单是多 P 视频；头像借用二维码那张透明图 */
export const BILI: { readonly [K in MusicSearchKind]: readonly MusicSearchItems[K][] } = {
  track: Array.from({ length: 6 }, (_, index) =>
    musicTrack(`BV${index + 1}_1`, {
      ref: { platform: 'bl', id: `BV${index + 1}_1` },
      title: `BL Video ${index + 1}`,
      artists: [{ ref: null, name: `UP ${index + 1}`, avatar: QR_IMAGE }],
      album: null,
      access: null,
      playCount: 12_000 * (index + 1),
      releaseDate: '2026-06-01',
      video: { qualities: [720] },
    }),
  ),
  album: [],
  artist: [],
  mv: [],
  playlist: [
    musicPlaylist('BV9', {
      ref: { platform: 'bl', id: 'BV9' },
      title: 'BL Live',
      trackCount: 3,
      playCount: 50_000,
      video: {
        owner: { ref: null, name: 'UP 9', avatar: QR_IMAGE },
        durationMs: 5_400_000,
        releaseDate: '2026-06-01',
      },
    }),
  ],
};

/**
 * 其他平台（经 lxserver）的曲目：25 首，没有会员与无版权标记，署名与专辑没有平台 ID，
 * 平台不给总数；标题带平台名，好和网易云的结果区分
 */
export const otherData = (
  platform: MusicPlatform,
): { readonly [K in MusicSearchKind]: readonly MusicSearchItems[K][] } => ({
  track: Array.from({ length: 25 }, (_, index) =>
    musicTrack(`${platform}${index + 1}`, {
      ref: { platform, id: `${platform}${index + 1}` },
      title: `${platform.toUpperCase()} Track ${String(index + 1).padStart(2, '0')}`,
      artists: [{ ref: null, name: 'Nujabes' }],
      album: { ref: null, title: 'Modal Soul' },
      access: null,
    }),
  ),
  album: Array.from({ length: 8 }, (_, index) =>
    musicAlbum(`${platform}${index + 1}`, {
      ref: { platform, id: `${platform}${index + 1}` },
      title: `${platform.toUpperCase()} Album ${index + 1}`,
    }),
  ),
  artist: [],
  playlist: [],
  mv: [],
});

/** `albums=many`：一位艺人 1500 张专辑，每页 200 张，页面自动取到 1000 张，往下滚才续取 */
export const MANY_ALBUMS = Array.from({ length: 1500 }, (_, index) =>
  musicAlbum(String(8000 + index), {
    title: `Many ${String(index + 1).padStart(4, '0')}`,
    releaseDate: `${2024 - Math.floor(index / 100)}-05-20`,
    trackCount: 12,
    artists: [{ ref: { platform: 'wy', id: '3000' }, name: 'Nujabes' }],
  }),
);
