import type { MessageKey } from '../../i18n/en.ts';
import type { InfoTag } from '../../track/info/trackInfoModel.ts';
import type { TagChange } from '../../track/tagEdits.ts';
import { CATALOG_TAG_NAMES, LABEL_TAG_NAMES } from '../albumTagNames.ts';
import { genreName } from './genreNames.ts';

/** 能补的字段，也是列出的先后 */
export const ALBUM_FIELDS = [
  'date',
  'genre',
  'label',
  'catalog',
  'barcode',
  'albumArtist',
  'trackNumber',
] as const;
export type AlbumField = (typeof ALBUM_FIELDS)[number];

export const FIELD_LABELS: Readonly<Record<AlbumField, MessageKey>> = {
  date: 'albumInfo.date',
  genre: 'albumInfo.genre',
  label: 'albumInfo.label',
  catalog: 'albumInfo.catalog',
  barcode: 'albumInfo.barcode',
  albumArtist: 'albumInfo.albumArtist',
  trackNumber: 'albumInfo.trackNumber',
};

/** 各字段的标签名：文件里有其中一个就沿用，都没有时写第一个 */
export const TAG_NAMES: Readonly<Record<AlbumField, readonly [string, ...string[]]>> = {
  date: ['DATE', 'YEAR'],
  genre: ['GENRE'],
  label: LABEL_TAG_NAMES,
  catalog: CATALOG_TAG_NAMES,
  barcode: ['BARCODE', 'UPC', 'EAN'],
  albumArtist: ['ALBUM ARTIST', 'ALBUMARTIST'],
  trackNumber: ['TRACKNUMBER', 'TRACK'],
};

/** 建议值来自哪里：平台、MusicBrainz，或文件夹名 */
export type FieldOrigin = 'wy' | 'tx' | 'mb' | 'folder';

/** 一个来源认出的专辑里能填进标签的内容，没有的为 null */
export interface AlbumFacts {
  readonly origin: FieldOrigin;
  /** 媒体库的曲目在这里都有对应 */
  readonly complete: boolean;
  /** 同一张专辑另有编号不同的版本，不能确定文件来自哪一版 */
  readonly editions: boolean;
  /** `YYYY-MM-DD`，也可能只有年或年月 */
  readonly date: string | null;
  readonly genres: readonly string[];
  readonly label: string | null;
  readonly catalog: string | null;
  readonly barcode: string | null;
  /** 几位艺人用分号隔开 */
  readonly artist: string | null;
  /** 媒体库各首的音轨号，与曲目同序；有一首对不上就为 null */
  readonly trackNumbers: readonly string[] | null;
}

/** 一项建议 */
export interface FieldProposal {
  readonly field: AlbumField;
  /** 建议的值；几个流派、几位艺人用分号隔开，写入时各是一个值。音轨号是首尾两个号 */
  readonly text: string;
  /** 用户改过的值没有来源 */
  readonly origin: FieldOrigin | null;
  /** 文件里现有的值；空着的为 null */
  readonly now: string | null;
  /** 勾选，要写入 */
  readonly on: boolean;
  /** 逐首不同的值，与曲目同序；整张相同的为 null */
  readonly perTrack: readonly string[] | null;
}

export interface FieldEdit {
  readonly text?: string;
  readonly on?: boolean;
}

type FieldEdits = ReadonlyMap<AlbumField, FieldEdit>;

/** 一个字段的几个值写在一起时的分隔，与 foobar2000 的属性窗口相同 */
export const SEPARATOR = '; ';
/** 可以有几个值的字段 */
const isMultiple = (field: AlbumField) => field === 'genre' || field === 'albumArtist';
const splitValues = (field: AlbumField, text: string) =>
  (isMultiple(field) ? text.split(/[;；]/) : [text]).map((value) => value.trim()).filter(Boolean);

function readField(tags: readonly InfoTag[], field: AlbumField) {
  for (const name of TAG_NAMES[field]) {
    const tag = tags.find((item) => item.name.toUpperCase() === name);
    const values = tag?.values.filter((value) => value.trim() !== '') ?? [];
    if (tag && values.length) return { name: tag.name, values };
  }
  return null;
}

const folded = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');

const digits = (text: string) => (text.match(/\d+/g) ?? []).map(Number).join('-');

/** 现有值不必改：写法不同不算，现有的日期更细也不算 */
function agrees(field: AlbumField, now: string, next: string): boolean {
  if (field === 'date') return `${digits(now)}-`.startsWith(`${digits(next)}-`);
  if (field === 'barcode') return now.replace(/\D+/g, '') === next.replace(/\D+/g, '');
  return folded(now) === folded(next);
}

/** 流通渠道与占位的写法，不是厂牌 */
const NOT_LABELS = new Set(
  [
    '東方同人音楽流通',
    '东方同人音乐流通',
    '未确定',
    '未知',
    '其他',
    '无',
    '独立发行',
    '[no label]',
  ].map(folded),
);
const HAN = /\p{Script=Han}/u;

interface Suggestion {
  readonly text: string;
  readonly origin: FieldOrigin;
  /** 空着的字段可以直接填 */
  readonly sure: boolean;
  readonly perTrack?: readonly string[];
}

/** 各来源排在前面的先用：平台上的日期可能是再版的，厂牌常是译名，以 MusicBrainz 为准 */
const ORDER: Readonly<Record<AlbumField, readonly FieldOrigin[]>> = {
  date: ['mb', 'wy', 'tx', 'folder'],
  genre: ['wy'],
  label: ['mb', 'wy', 'tx'],
  catalog: ['mb', 'folder'],
  barcode: ['mb'],
  albumArtist: ['mb', 'wy', 'tx'],
  trackNumber: ['mb', 'wy', 'tx'],
};

function suggest(
  field: AlbumField,
  facts: AlbumFacts,
  written: ReadonlyMap<string, string>,
): Suggestion | null {
  const { origin, complete } = facts;
  const edition = complete && !facts.editions;
  const plain = (text: string | null, sure = complete) => (text ? { text, origin, sure } : null);
  switch (field) {
    case 'date':
      return plain(facts.date);
    case 'genre': {
      const names = facts.genres.flatMap((genre) => genreName(genre, written) ?? []);
      return plain([...new Set(names)].join(SEPARATOR));
    }
    case 'label': {
      const { label } = facts;
      if (!label || NOT_LABELS.has(folded(label))) return null;
      return plain(label, edition && (origin === 'mb' || !HAN.test(label)));
    }
    case 'catalog':
      return plain(facts.catalog, edition);
    case 'barcode':
      return plain(facts.barcode, edition);
    case 'albumArtist':
      return plain(facts.artist, false);
    case 'trackNumber': {
      const numbers = facts.trackNumbers;
      const [first, last] = [numbers?.[0], numbers?.at(-1)];
      if (!numbers || !first || !last) return null;
      const text = numbers.length > 1 ? `${first}–${last}` : first;
      return { text, origin, sure: complete, perTrack: numbers };
    }
  }
}

const yearOf = (date: string) => /\d{4}/.exec(date)?.[0];

/**
 * 取排在最前的一项。日期再看其余来源：取写得更细的；有几个版本时，同一年里取最早的，那是首次发行。
 * 年份有分歧时要由用户确认
 */
function preferred(
  field: AlbumField,
  found: readonly Suggestion[],
  editions: boolean,
): Suggestion | undefined {
  const [first] = found;
  if (!first || field !== 'date') return first;
  const sameYear = found.filter(({ text }) => yearOf(text) === yearOf(first.text));
  const full = sameYear.filter(({ text }) => digits(text).split('-').length === 3);
  const best = editions
    ? full.sort((a, b) => a.text.localeCompare(b.text))[0]
    : full.find(({ text }) => agrees(field, text, first.text));
  return { ...(best ?? first), sure: (best ?? first).sure && sameYear.length === found.length };
}

/**
 * 按各首的标签与各来源认出的内容列出建议。空着的字段缺省勾选，与现有值不同的列出但不勾选；
 * 排在最前的来源与现有值一致时，其余来源的不同不列
 */
export function albumProposals(
  tags: readonly (readonly InfoTag[])[],
  sources: readonly AlbumFacts[],
  edits: FieldEdits,
  /** 媒体库里已有的流派写法，见 `genreName` */
  written: ReadonlyMap<string, string>,
): readonly FieldProposal[] {
  const proposals: FieldProposal[] = [];
  for (const field of ALBUM_FIELDS) {
    const found = tags.map((item) => readField(item, field)?.values.join(SEPARATOR) ?? '');
    const present = found.filter(Boolean);
    const values = [...new Set(present)];
    const numbered = field === 'trackNumber';
    const now = !present.length
      ? null
      : numbered && present.length > 1
        ? `${present[0]}–${present.at(-1)}`
        : values.join(SEPARATOR);
    const full = present.length === tags.length;
    const best = preferred(
      field,
      ORDER[field]
        .flatMap((origin) => sources.filter((item) => item.origin === origin))
        .flatMap((item) => suggest(field, item, written) ?? []),
      sources.some(({ editions }) => editions),
    );
    const edit = edits.get(field);
    const single = values.length === 1 ? values[0] : undefined;
    if (!best) continue;
    // 名字相同，但几位连写成了一个值，要拆开
    const merged =
      single !== undefined &&
      isMultiple(field) &&
      folded(single) === folded(best.text) &&
      splitValues(field, single).length < splitValues(field, best.text).length;
    // 音轨号只在整张都没有时补；专辑艺人改了会换掉专辑的归并，同样只补空着的
    const fixed = (numbered || field === 'albumArtist') && present.length > 0;
    const settled = full && single !== undefined && agrees(field, single, best.text);
    if (!merged && (fixed || settled)) continue;
    // 只有一部分曲目写了、又与来源一致：把已有的写法补给其余的
    const spread = !merged && single !== undefined && agrees(field, single, best.text);
    const text = edit?.text ?? (spread ? single : best.text);
    const blank = now === null || spread;
    proposals.push({
      field,
      text,
      origin: edit?.text === undefined || edit.text === best.text ? best.origin : null,
      now: blank ? null : now,
      on: (edit?.on ?? (blank && best.sure)) && text.trim() !== '',
      perTrack: best.perTrack ?? null,
    });
  }
  return proposals;
}

/** 把勾选的各项写进第 `at` 首要改的标签；已经是这个值的不改 */
export function changesFor(
  tags: readonly InfoTag[],
  at: number,
  proposals: readonly FieldProposal[],
): readonly TagChange[] {
  return proposals.flatMap(({ field, text, on, perTrack }) => {
    if (!on) return [];
    const now = readField(tags, field);
    const name = now?.name ?? TAG_NAMES[field][0];
    const own = perTrack ? perTrack[at] : text;
    const after = splitValues(field, own ?? '');
    const before = tags.find((tag) => tag.name === name)?.values ?? [];
    const same = before.length === after.length && after.every((value, i) => value === before[i]);
    return same || !after.length ? [] : [{ name, before, after }];
  });
}

const CATALOG = /(?<![A-Za-z0-9])([A-Z][A-Z0-9]{1,9}-\d{2,6}[A-Z]?)(?![A-Za-z0-9])/g;
/** 样子像编号、写的却是格式与碟号的前缀 */
const NOT_CATALOG = /^(?:FLAC|MP3|AAC|ALAC|WAV|APE|DSD|SACD|HI|CD|DISC|VOL|WEB|EAC|BIT)-/;
const FULL_DATE = /(?<!\d)((?:19|20)\d{2})[.\-_/年](\d{1,2})[.\-_/月](\d{1,2})(?!\d)/;
const DISC_FOLDER = /^(?:disc|disk|cd)\s*\d+/i;

/** 从专辑所在的文件夹名里读编号与完整的日期；曲目按碟分文件夹时读上一级 */
export function folderFacts(path: string): AlbumFacts | null {
  const folders = path.split(/[/\\]/).slice(0, -1);
  const last = folders.at(-1) ?? '';
  const name = (DISC_FOLDER.test(last) ? folders.at(-2) : last) ?? '';
  const catalog = [...name.matchAll(CATALOG)]
    .map(([, code]) => code ?? '')
    .find((code) => !NOT_CATALOG.test(code));
  const [, year, month = '', day = ''] = FULL_DATE.exec(name) ?? [];
  const valid =
    year && Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31;
  if (!catalog && !valid) return null;
  return {
    origin: 'folder',
    complete: true,
    editions: false,
    date: valid ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` : null,
    genres: [],
    label: null,
    catalog: catalog ?? null,
    barcode: null,
    artist: null,
    trackNumbers: null,
  };
}
