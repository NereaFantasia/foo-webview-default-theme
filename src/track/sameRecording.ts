import type { LibraryTrackPartial } from 'foo-webview-sdk';
import type { MusicAlbum, MusicTrack } from '../server/musicObjects.ts';

// 不同平台的同一首歌、同一张专辑：几个平台合在一起列出时据此去重

const folded = (text: string) => text.trim().toLowerCase();

/** 名字相同：去掉首尾空白、不分大小写 */
export function sameName(a: string, b: string): boolean {
  const left = folded(a);
  return left !== '' && left === folded(b);
}

/** 两组署名里至少有一位相同 */
export function shareArtist(
  a: readonly { readonly name: string }[],
  b: readonly { readonly name: string }[],
): boolean {
  return a.some((left) => b.some((right) => sameName(left.name, right.name)));
}

/** 同一首歌：曲名相同，且至少一位艺人相同，或时长相差不到 1 秒。各平台对同一位艺人的写法可能不同，如中文名与英文名 */
export function sameTrack(a: MusicTrack, b: MusicTrack): boolean {
  if (!sameName(a.title, b.title)) return false;
  const near =
    a.durationMs !== null && b.durationMs !== null && Math.abs(a.durationMs - b.durationMs) < 1000;
  return near || shareArtist(a.artists, b.artists);
}

/** 同一张专辑：标题相同、至少一位艺人相同 */
export function sameAlbum(a: MusicAlbum, b: MusicAlbum): boolean {
  return sameName(a.title, b.title) && shareArtist(a.artists, b.artists);
}

/** 媒体库曲目里的艺人字段按这些写法拆成几位 */
const ARTIST_SEPARATORS = /[,&;/]| feat\.? /i;

/** 同一首歌：曲名相同（不分大小写），媒体库的艺人至少一位出现在在线曲目的艺人里，时长相差不到 2 秒 */
export function sameSong(local: LibraryTrackPartial, online: MusicTrack): boolean {
  const title = (local.title ?? '').toLowerCase();
  if (!title || title !== online.title.toLowerCase() || online.durationMs === null) return false;
  if (Math.abs((local.duration ?? 0) * 1000 - online.durationMs) >= 2000) return false;
  const credited = online.artists.map((artist) => artist.name.toLowerCase()).join('\n');
  return (local.artist ?? '')
    .toLowerCase()
    .split(ARTIST_SEPARATORS)
    .some((part) => part.trim() !== '' && credited.includes(part.trim()));
}
