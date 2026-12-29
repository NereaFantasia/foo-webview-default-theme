import type { MusicAbout, MusicKey } from '../../server/musicFacts.ts';
import {
  isMvTrack,
  readMusicRef,
  type MusicAlbum,
  type MusicPlatform,
  type MusicRef,
  type MusicTrack,
} from '../../server/musicObjects.ts';

/** 写进 `ONLINE_PLATFORM` 的名称。固定用中文：媒体库按它分组，不随界面语言变 */
export const PLATFORM_TAG_NAMES: Readonly<Record<MusicPlatform, string>> = {
  wy: '网易云音乐',
  tx: 'QQ 音乐',
  kw: '酷我音乐',
  kg: '酷狗音乐',
  mg: '咪咕音乐',
  bl: '哔哩哔哩',
  am: 'Apple Music',
};

/** 平台在可下载集合里，且这一项不是 MV。界面使用 `canDownloadAtom`，同时检查总开关与模块能力 */
export const canDownload = (ref: MusicRef, platforms: ReadonlySet<MusicPlatform>): boolean =>
  !isMvTrack(ref) && platforms.has(ref.platform);

/** `ONLINE_SOURCE` 的值，用来认出同一首 */
export const sourceMark = (ref: MusicRef): string => `${ref.platform}:${ref.id}`;

/** 把标签里的 `ONLINE_SOURCE` 还原为曲目引用；格式或平台无效时答 null */
export function parseSourceMark(value: string | null | undefined): MusicRef | null {
  if (typeof value !== 'string') return null;
  const colon = value.indexOf(':');
  if (colon <= 0 || colon >= value.length - 1) return null;
  return readMusicRef({ platform: value.slice(0, colon), id: value.slice(colon + 1) });
}

/** 调性转成通用 `INITIALKEY` 标签写法（如 `C`、`F#`、`Bm`） */
export const formatKeyTag = (key: MusicKey): string =>
  `${key.tonic}${key.mode === 'minor' ? 'm' : ''}`;

/** 曲目所在的专辑里，下载要用的几项 */
export type DownloadAlbum = Pick<MusicAlbum, 'title' | 'artists'>;

/** 曲目介绍里，下载要写入的进阶信息 */
export type DownloadAbout = Pick<
  MusicAbout,
  'genres' | 'editions' | 'release' | 'bpm' | 'locale' | 'language' | 'analysis' | 'composer'
>;

/**
 * 下载的文件要写的标签，没有值的字段不出现；MV 返回 null。
 * 专辑名与专辑艺人以 `album` 为准，缺失时回退到 `about.release.albumArtists` 或曲目第一位艺人。
 * 立体声下载只保留母带标记（如 Apple Digital Master），不写杜比全景声标记
 */
export function downloadTags(
  track: MusicTrack,
  album: DownloadAlbum | null = null,
  about: DownloadAbout | null = null,
): Record<string, string[]> | null {
  if (isMvTrack(track.ref)) return null;
  const platform = PLATFORM_TAG_NAMES[track.ref.platform];
  const artists = track.artists.map((artist) => artist.name);
  const albumArtists = album?.artists.length
    ? album.artists.map(({ name }) => name)
    : about?.release?.albumArtists?.length
      ? about.release.albumArtists
      : artists.slice(0, 1);
  const adm = about?.editions?.includes('Apple Digital Master') ? ['1'] : [];
  const fields: readonly (readonly [string, readonly (string | number | null | undefined)[]])[] = [
    ['TITLE', [track.title]],
    ['ARTIST', artists],
    ['ALBUM', [album?.title ?? track.album?.title]],
    ['ALBUM ARTIST', albumArtists],
    ['COMPOSER', [about?.composer]],
    ['TRACKNUMBER', [track.trackNumber]],
    ['DISCNUMBER', [track.disc]],
    ['DATE', [track.releaseDate]],
    ['GENRE', about?.genres ?? []],
    ['BPM', [about?.bpm]],
    ['INITIALKEY', [about?.analysis?.key ? formatKeyTag(about.analysis.key) : null]],
    ['LANGUAGE', [about?.locale ?? about?.language]],
    ['LABEL', [about?.release?.label]],
    ['ISRC', [about?.release?.isrc]],
    ['UPC', [about?.release?.upc]],
    ['COPYRIGHT', [about?.release?.copyright]],
    ['ITUNESADVISORY', [track.explicit ? 1 : null]],
    ['APPLE_DIGITAL_MASTER', adm],
    ['ONLINE_PLATFORM', [platform]],
    ['ONLINE_SOURCE', [sourceMark(track.ref)]],
  ];
  return Object.fromEntries(
    fields.flatMap(([name, values]) => {
      const present = values
        .filter((value) => value !== undefined && value !== null && value !== '')
        .map(String);
      return present.length ? [[name, present]] : [];
    }),
  );
}
