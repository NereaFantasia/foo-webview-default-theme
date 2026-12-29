import type { LibraryTrack } from 'foo-webview-sdk';
import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';

/** 曲名后面括号里的说明，或「 - Live」「 - 2011 Remaster」一类的后缀 */
const SUFFIX = /\s*(?:[([（【〔].*|\s[-–—]\s.*)$/;
/** 许多专辑里都有、彼此并不是同一首的曲名 */
const GENERIC =
  /^(?:intro|outro|interlude|prelude|skit|untitled|hidden track|bonus track|序曲|前奏|间奏|尾声)$/i;
/** 一次查询最多取回几首 */
const QUERY_LIMIT = 100;

/** 去掉版本说明的曲名；整个曲名都在括号里时照原样 */
export function songStem(title: string): string {
  return title.replace(SUFFIX, '').trim() || title.trim();
}

const folded = (text: string) => text.normalize('NFKC').toLocaleLowerCase();

/**
 * 同一位艺人名下、去掉版本说明后曲名相同的其他曲目，按日期从早到晚。没有署名、曲名过于通用时答空；
 * fb2k 查询的引号里放不了引号，曲名或艺人带引号的也答空
 */
export async function findSongVersions(
  host: { readonly library: Pick<typeof fb.library, 'query'> },
  track: LibraryTrack,
): Promise<readonly LibraryTrack[]> {
  const stem = songStem(track.title);
  const artist = track.artists[0] ?? '';
  if (!stem || !artist || GENERIC.test(stem) || `${stem}${artist}`.includes('"')) return [];
  const answer = await settle(() =>
    host.library.query(`artist IS "${artist}" AND title HAS "${stem}"`, '%date%', QUERY_LIMIT),
  );
  if (!answer || answer.success === false) return [];
  return (answer.tracks as LibraryTrack[]).filter(
    (other) => other.handle !== track.handle && folded(songStem(other.title)) === folded(stem),
  );
}
