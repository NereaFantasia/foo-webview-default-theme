import type { LibraryTrack } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { evalBatchRows } from '../../host/evalBatchRows.ts';
import {
  FORMAT_PATTERN,
  kiloHertz,
  parseFormatDetail,
  type FormatDetail,
} from '../../track/trackFormat.ts';
import { trackPathOf } from '../../host/libraryContract.ts';
import { dateFormat } from '../../i18n/formats.ts';
import { CATALOG_TAG_NAMES, LABEL_TAG_NAMES } from '../albumTagNames.ts';

export interface AlbumFactsFace {
  titleformat: Pick<typeof fb.titleformat, 'evalBatch'>;
}

/** 曲目行里没有、详情页要另外求值的几项 */
export interface AlbumFacts {
  /** 第一首的编码方式与位深；取不到为 null */
  readonly format: FormatDetail | null;
  /** 各碟的副标题（`%discsubtitle%`），按碟号；没有副标题的碟不在里面 */
  readonly discTitles: ReadonlyMap<number, string>;
  /** 第一首的厂牌、编号与版权行；没有这个标签时是空串 */
  readonly label: string;
  readonly catalog: string;
  readonly copyright: string;
}

const NO_FACTS: AlbumFacts = {
  format: null,
  discTitles: new Map(),
  label: '',
  catalog: '',
  copyright: '',
};

/** 标签值里不会有的控制字符 */
const SEPARATOR = '\u001f';
const firstOf = (names: readonly string[]) =>
  names.reduceRight((rest, name) => `$if2(%${name.toLowerCase()}%,${rest})`, '');
/**
 * 第一段是格式与碟副标题：副标题里可能有 `|`，拆的时候前两段之后的全归它。其后依次是厂牌、编号与版权行
 */
const PATTERN = [
  `${FORMAT_PATTERN}|[%discsubtitle%]`,
  firstOf(LABEL_TAG_NAMES),
  firstOf(CATALOG_TAG_NAMES),
  '[%copyright%]',
].join('$char(31)');

/** 每张碟的第一首，按碟号的先后 */
function discLeaders(tracks: readonly LibraryTrack[]): LibraryTrack[] {
  const leaders = new Map<number, LibraryTrack>();
  for (const track of tracks) {
    if (!leaders.has(track.discNumber)) leaders.set(track.discNumber, track);
  }
  return [...leaders.values()];
}

/**
 * 一次求出第一首的几项与各碟的副标题：对每张碟的第一首求值，副标题取那一首的。宿主答失败时答 `NO_FACTS`，
 * 页面只少写这几项
 */
export async function readAlbumFacts(
  host: AlbumFactsFace,
  tracks: readonly LibraryTrack[],
): Promise<AlbumFacts> {
  const leaders = discLeaders(tracks);
  if (leaders.length === 0) return NO_FACTS;
  const rows = await evalBatchRows(host, PATTERN, leaders.map(trackPathOf));
  if (!rows) return NO_FACTS;
  let facts = NO_FACTS;
  const discTitles = new Map<number, string>();
  rows.forEach((row, at) => {
    const leader = leaders[at];
    if (!leader || !row?.success || row.result === undefined) return;
    const [head = '', ...credits] = row.result.split(SEPARATOR);
    const [encoding = '', bits = '', ...rest] = head.split('|');
    if (at === 0) {
      const [label = '', catalog = '', copyright = ''] = credits.map((text) => text.trim());
      const format = parseFormatDetail(`${encoding}|${bits}`);
      facts = { ...facts, format, label, catalog, copyright };
    }
    const title = rest.join('|').trim();
    if (title) discTitles.set(leader.discNumber, title);
  });
  return { ...facts, discTitles };
}

/**
 * 日期标签按界面语言写成年月日；标签只有年或年月时只写到那里，认不出的照原文写
 */
export function releaseDateText(tag: string, locale: string): string {
  const text = tag.trim();
  const parts =
    /^(\d{4})(?:[-./](\d{1,2})(?:[-./](\d{1,2}))?)?(?:[T ].*)?$/.exec(text) ??
    /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!parts) return text;
  const [year = 0, month = 0, day = 0] = parts.slice(1).map((part) => Number(part || 0));
  const date = new Date(Date.UTC(year, Math.max(0, month - 1), day || 1));
  if (month > 12 || (day > 0 && date.getUTCDate() !== day)) return text;
  return dateFormat(locale, {
    timeZone: 'UTC',
    year: 'numeric',
    ...(month > 0 ? { month: 'long' } : {}),
    ...(month > 0 && day > 0 ? { day: 'numeric' } : {}),
  }).format(date);
}

/** 事实行里的格式要的几项；照专辑的第一首写，文案由页面按语言包拼 */
export type FormatFact =
  | {
      readonly kind: 'lossless';
      readonly codec: string;
      readonly bits: number;
      readonly rate: string;
    }
  | { readonly kind: 'lossy'; readonly codec: string; readonly bitrate: number }
  | { readonly kind: 'rate'; readonly codec: string; readonly rate: string }
  | { readonly kind: 'codec'; readonly codec: string };

/**
 * 第一首的格式：无损写位深与采样率，有损写比特率；编码方式或位深取不到时只写采样率，采样率也没有就只写
 * 编码。编码不知道时答 null，事实行不写这一项
 */
export function formatFactOf(
  track: Pick<LibraryTrack, 'codec' | 'sampleRate' | 'bitrate'> | undefined,
  format: FormatDetail | null,
): FormatFact | null {
  const codec = track?.codec.trim().toUpperCase() ?? '';
  if (!track || !codec) return null;
  const rate = track.sampleRate > 0 ? kiloHertz(track.sampleRate) : '';
  if (format?.lossless === false && track.bitrate > 0) {
    return { kind: 'lossy', codec, bitrate: track.bitrate };
  }
  if (format?.lossless === true && format.bits !== null && rate) {
    return { kind: 'lossless', codec, bits: format.bits, rate };
  }
  return rate ? { kind: 'rate', codec, rate } : { kind: 'codec', codec };
}
