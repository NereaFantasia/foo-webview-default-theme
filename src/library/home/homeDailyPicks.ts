import { albumKeyOf, type Album } from '../../host/libraryContract.ts';
import { defineLocalPref, type PrefStorage } from '../../kit/localPref.ts';
import type { HomePickPool } from './homeModel.ts';

export const HOME_DAILY_PICKS_KEY = 'default-theme.home.daily-picks.v1';
/** 一天最多挑的张数 */
const PICK_COUNT = 12;
/** 每位艺人最多挑的张数 */
const PER_ARTIST = 2;
/** 挑过的专辑隔这么多天才会再出 */
const REPEAT_DAYS = 30;
/** 挑出的少于这么多张时整行不出 */
export const DAILY_PICK_MIN = 4;
const DAY_MS = 24 * 60 * 60 * 1000;

const REASONS = ['artist', 'stale', 'unplayed'] as const;
/** 来由：常听的艺人、半年没听、还没听过 */
export type HomePickReason = (typeof REASONS)[number];

export interface HomePick {
  readonly album: Album;
  readonly reason: HomePickReason;
}

/** 挑过的一张：专辑键、挑中那天的本地日期（YYYY-MM-DD）与来由 */
interface PickRecord {
  readonly key: string;
  readonly day: string;
  readonly reason: HomePickReason;
}

function parseRecords(raw: string): readonly PickRecord[] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((row: unknown): PickRecord[] => {
    if (typeof row !== 'object' || row === null) return [];
    const key: unknown = Reflect.get(row, 'key');
    const day: unknown = Reflect.get(row, 'day');
    const reason = REASONS.find((item) => item === Reflect.get(row, 'reason'));
    return typeof key === 'string' &&
      typeof day === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      reason
      ? [{ key, day, reason }]
      : [];
  });
}

const history = defineLocalPref<readonly PickRecord[]>({
  key: HOME_DAILY_PICKS_KEY,
  fallback: [],
  parse: parseRecords,
  format: (records) => JSON.stringify(records),
});

const pad = (value: number) => String(value).padStart(2, '0');
const dayOf = (at: number) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const midnightOf = (day: string) => {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(year, month - 1, date).getTime();
};

/** mulberry32，取值 [0, 1)：同一个种子给出同一串数 */
function seededRandom(text: string): () => number {
  let state = 0;
  for (const char of text) state = (Math.imul(state, 31) + char.charCodeAt(0)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j] as T, pool[i] as T];
  }
  return pool;
}

/** 常听艺人的专辑与久没听、没听过的专辑两组交替排，一组不够时由另一组补；组内按 `day` 打乱 */
function pickDaily(pool: HomePickPool, recent: ReadonlySet<string>, day: string): HomePick[] {
  const random = seededRandom(day);
  const fresh = (album: Album) => !recent.has(albumKeyOf(album));
  const tagged = (albums: readonly Album[], reason: HomePickReason) =>
    albums.filter(fresh).map((album): HomePick => ({ album, reason }));
  const groups = [
    shuffled(
      pool.artists.flatMap((albums) => tagged(albums, 'artist').slice(0, PER_ARTIST)),
      random,
    ),
    shuffled([...tagged(pool.stale, 'stale'), ...tagged(pool.unplayed, 'unplayed')], random),
  ];
  const picks: HomePick[] = [];
  const taken = new Set<string>();
  const longest = Math.max(...groups.map((group) => group.length));
  for (let at = 0; at < longest && picks.length < PICK_COUNT; at++) {
    for (const group of groups) {
      const pick = group[at];
      if (!pick || picks.length >= PICK_COUNT || taken.has(albumKeyOf(pick.album))) continue;
      taken.add(albumKeyOf(pick.album));
      picks.push(pick);
    }
  }
  return picks;
}

/**
 * 今天的精选。今天挑过就按记下的次序取回，专辑已不在 `albums` 里的略去；没挑过就从 `pool` 挑一批记下，
 * 同一天挑出的相同。近 30 天挑过的专辑不再挑。挑出的少于 `DAILY_PICK_MIN` 张时不记，下次读完统计再挑
 */
export function takeDailyPicks(
  pool: HomePickPool,
  albums: readonly Album[],
  now: number,
  storage?: PrefStorage | null,
): readonly HomePick[] {
  const today = dayOf(now);
  const records = history.read(storage).filter((record) => {
    const age = Math.round((midnightOf(today) - midnightOf(record.day)) / DAY_MS);
    return age >= 0 && age < REPEAT_DAYS;
  });
  const kept = records.filter((record) => record.day === today);
  if (kept.length) {
    const catalog = new Map<string, Album>(albums.map((album) => [albumKeyOf(album), album]));
    return kept.flatMap(({ key, reason }) => {
      const album = catalog.get(key);
      return album ? [{ album, reason }] : [];
    });
  }
  const picks = pickDaily(pool, new Set(records.map((record) => record.key)), today);
  if (picks.length >= DAILY_PICK_MIN)
    history.write(
      [
        ...records,
        ...picks.map(({ album, reason }) => ({ key: albumKeyOf(album), day: today, reason })),
      ],
      storage,
    );
  return picks;
}
