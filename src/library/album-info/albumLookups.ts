import {
  ALBUM_LOOKUPS_ENTRY_LIMIT,
  type AlbumLookupRow,
} from '../../server/albumLookupsProtocol.ts';
import type { Album } from '../../host/libraryContract.ts';
import type { AlbumFacts } from './albumFields.ts';
import { ALBUM_SOURCES, type AlbumSourceId } from './albumSources.ts';

/** 一个来源认出的专辑 */
export interface FoundFacts {
  readonly title: string;
  /** 有对应的曲目数 */
  readonly matched: number;
  readonly facts: AlbumFacts;
}

/** 一张专辑查过之后留下的记录 */
export interface LookupRecord {
  /** 查的时候这张专辑的曲数与时长，见 `stampOf` */
  readonly stamp: string;
  /** 已经答复过的来源，没认出也算 */
  readonly asked: readonly AlbumSourceId[];
  readonly found: readonly FoundFacts[];
  /** 用户不再处理这一张 */
  readonly ignored: boolean;
}

/** 曲数与总时长变了，先前查到的内容不再可信 */
export const stampOf = (album: Pick<Album, 'trackCount' | 'duration'>) =>
  `${album.trackCount}|${Math.round(album.duration)}`;

/** 记录的格式与判定规则的版本；改了就加一，以前存的重新查 */
const VERSION = 1;

type Json = Readonly<Record<string, unknown>>;
const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readFound(raw: unknown): FoundFacts | null {
  if (!isJson(raw) || !isJson(raw.facts)) return null;
  const { title, matched, facts } = raw;
  const { complete, editions, date, genres, label, catalog, barcode, artist } = facts;
  const origin = ALBUM_SOURCES.find((id) => id === facts.origin);
  if (
    !origin ||
    typeof title !== 'string' ||
    typeof matched !== 'number' ||
    typeof complete !== 'boolean' ||
    typeof editions !== 'boolean' ||
    !Array.isArray(genres) ||
    !genres.every((genre) => typeof genre === 'string') ||
    !textOrNull(date) ||
    !textOrNull(label) ||
    !textOrNull(catalog) ||
    !textOrNull(barcode) ||
    !textOrNull(artist)
  )
    return null;
  return {
    title,
    matched,
    facts: {
      origin,
      complete,
      editions,
      date,
      genres,
      label,
      catalog,
      barcode,
      artist,
      trackNumbers: null,
    },
  };
}

/** 内容不完整或版本不同时答 null，当作没查过 */
export function readLookupRecord(data: string): LookupRecord | null {
  const raw = parse(data);
  if (!isJson(raw) || raw.v !== VERSION || typeof raw.stamp !== 'string') return null;
  if (!Array.isArray(raw.asked) || !Array.isArray(raw.found)) return null;
  const { asked } = raw;
  const found = raw.found.map(readFound);
  if (!found.every((item) => item !== null)) return null;
  return {
    stamp: raw.stamp,
    asked: ALBUM_SOURCES.filter((id) => asked.includes(id)),
    found,
    ignored: raw.ignored === true,
  };
}

export const writeLookupRecord = (record: LookupRecord) =>
  JSON.stringify({ v: VERSION, ...record });

type LookupChanges = ReadonlyMap<string, LookupRecord | null>;

/** 把查找记录换成本地服务存的行。键是专辑键，里面有控制字符，编码后再存 */
export const lookupRows = (records: LookupChanges): readonly AlbumLookupRow[] =>
  [...records]
    .map(([key, record]) => ({
      key: JSON.stringify(key),
      data: record && writeLookupRecord(record),
    }))
    .filter(({ data }) => data === null || data.length <= ALBUM_LOOKUPS_ENTRY_LIMIT);

/** 不合格的行当作没查过 */
export function lookupRecords(rows: readonly AlbumLookupRow[]): ReadonlyMap<string, LookupRecord> {
  const records = new Map<string, LookupRecord>();
  for (const { key, data } of rows) {
    const record = data === null ? null : readLookupRecord(data);
    const name = parse(key);
    if (record && typeof name === 'string') records.set(name, record);
  }
  return records;
}
