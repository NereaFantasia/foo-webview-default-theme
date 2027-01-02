import { openStoreDatabase, sizedTable } from '../storeDatabase.ts';
import {
  readMusicDiscover,
  type MusicDiscoverKind,
  type MusicDiscoverRequest,
  type MusicDiscoverResults,
} from '../../src/server/musicDiscover.ts';
import {
  readMusicCategories,
  readMusicCategoryPage,
  type MusicCategory,
  type MusicCategoryPage,
} from '../../src/server/musicCategory.ts';
import { MusicError } from '../../src/server/musicError.ts';
import {
  readMusicAbout,
  readMusicFacts,
  type MusicAbout,
  type MusicFacts,
} from '../../src/server/musicFacts.ts';
import type { MusicPlatform, MusicRef } from '../../src/server/musicObjects.ts';
import {
  readMusicPersonal,
  type MusicPersonalKind,
  type MusicPersonalResults,
} from '../../src/server/musicPersonal.ts';
import {
  readMusicSearchResult,
  type MusicSearchKind,
  type MusicSearchRequest,
  type MusicSearchResult,
} from '../../src/server/musicProtocol.ts';
import {
  readMusicArtistAlbums,
  type MusicArtistAlbumsRequest,
} from '../../src/server/musicArtistAlbums.ts';
import { isPartial } from '../../src/server/musicSource.ts';

/** 总量上限，字节 */
const STORE_BYTES = 20 * 1024 * 1024;
const HOUR_MS = 3_600_000;
/** 公共推荐的有效期，毫秒 */
const DISCOVER_MS: Readonly<Record<MusicDiscoverKind, number>> = {
  banners: HOUR_MS,
  charts: HOUR_MS,
  playlists: 24 * HOUR_MS,
  'new-tracks': 6 * HOUR_MS,
  'new-albums': 6 * HOUR_MS,
  videos: 6 * HOUR_MS,
};
/** 搜索页的类别与类别页的有效期，毫秒 */
const CATEGORIES_MS = 24 * HOUR_MS;
const CATEGORY_MS = 6 * HOUR_MS;
/** 曲目资料的有效期，毫秒 */
const FACTS_MS = 24 * HOUR_MS;
/** 曲目介绍的存档格式：加了字段或取法变了就换一个，以前存的不再用 */
const ABOUT_FORMAT = 6;
/** 艺人专辑名单的有效期，毫秒 */
const ARTIST_ALBUMS_MS = 24 * HOUR_MS;
/** 艺人专辑名单的取法变了就换一个，以前存的不再用 */
const ARTIST_ALBUMS_FORMAT = 2;
/** 有一部分没取到的推荐与曲目资料留多久，毫秒 */
const PARTIAL_MS = 5 * 60_000;
/**
 * 按天存的个人推荐，存到下一个本地 6:00：平台的每日内容一般在那时更新
 * `shelves` 与 `album-picks` 在一天之内就会改，不按天存
 */
const DAILY_KINDS: readonly MusicPersonalKind[] = ['radar', 'artist-new'];
const DAY_START_HOUR = 6;
/** 搜索的一页留多久，毫秒。下拉预览与结果页常搜同一个词 */
const SEARCH_MS = 5 * 60_000;
const SEARCH_KEPT = 50;

function nextDayStart(at: number): number {
  const next = new Date(at);
  next.setHours(DAY_START_HOUR, 0, 0, 0);
  if (next.getTime() <= at) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/** 请求方撤销时只让它自己先返回，取数继续，结果照样留给后来的请求 */
function waitFor<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new MusicError('cancelled'));
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new MusicError('cancelled'));
    signal.addEventListener('abort', stop, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

function checked<T>(value: T | null): T {
  if (value === null) throw new MusicError('invalid-upstream');
  return value;
}

/**
 * 来源包答复的缓存。公共推荐、按天的个人推荐、艺人的专辑名单与曲目资料存进 SQLite，后端重启后有效期内照样答；搜索在内存里留几分钟。
 * 存进 SQLite 的几类，同一个键同时只向来源包取一次，取数用 `load` 收到的信号，不跟着某一个请求撤销。失败与读不出的答复不留
 */
export function openUpstreamCache(path: string, now: () => number = Date.now) {
  const lifetime = new AbortController();
  const db = openStoreDatabase(
    path,
    `CREATE TABLE IF NOT EXISTS answers (key TEXT PRIMARY KEY, platform TEXT NOT NULL,
      data TEXT NOT NULL, until INTEGER NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS answers_used ON answers (used)`,
  );
  const table = sizedTable(db, {
    table: 'answers',
    key: 'key',
    size: 'LENGTH(CAST(key AS BLOB)) + LENGTH(CAST(data AS BLOB))',
    order: 'used DESC, key',
    limit: STORE_BYTES,
  });
  const select = db.prepare('SELECT data, until FROM answers WHERE key = ?');
  const touch = db.prepare('UPDATE answers SET used = ? WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO answers (key, platform, data, until, used) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key)
     DO UPDATE SET data = excluded.data, until = excluded.until, used = excluded.used`,
  );
  const running = new Map<string, Promise<unknown>>();
  const searches = new Map<string, { readonly until: number; readonly raw: unknown }>();

  function stored<T>(key: string, read: (raw: unknown) => T | null): T | null {
    try {
      const row = select.get(key);
      if (typeof row?.data !== 'string' || Number(row.until) <= now()) return null;
      const value = read(JSON.parse(row.data));
      if (value !== null) touch.run(now(), key);
      return value;
    } catch {
      return null;
    }
  }

  function store(key: string, platform: MusicPlatform, value: unknown, until: number): void {
    try {
      db.exec('BEGIN');
      try {
        upsert.run(key, platform, JSON.stringify(value), until, now());
        table.trim([key]);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch {
      // 存不下只是下次照常问来源包
    }
  }

  /** 有效期内答存着的；否则向来源包取，读得出就存到 `until(取到的答复)` */
  function saved<T>(
    key: string,
    platform: MusicPlatform,
    signal: AbortSignal,
    read: (raw: unknown) => T | null,
    load: (signal: AbortSignal) => Promise<unknown>,
    until: (raw: unknown) => number,
  ): Promise<T> {
    const hit = stored(key, read);
    if (hit !== null) return Promise.resolve(hit);
    let work = running.get(key);
    if (!work) {
      const started = load(lifetime.signal)
        .then((raw) => {
          const value = read(raw);
          if (value !== null) store(key, platform, value, until(raw));
          return raw;
        })
        .finally(() => {
          if (running.get(key) === started) running.delete(key);
        });
      running.set(key, started);
      work = started;
    }
    return waitFor(work, signal).then((raw) => checked(read(raw)));
  }

  return {
    discover<K extends MusicDiscoverKind>(
      platform: MusicPlatform,
      input: MusicDiscoverRequest & { readonly kind: K },
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<unknown>,
    ): Promise<MusicDiscoverResults[K]> {
      const area = 'area' in input ? input.area : null;
      return saved(
        JSON.stringify(['discover', platform, input.kind, area]),
        platform,
        signal,
        (raw) => readMusicDiscover(raw, input.kind),
        load,
        (raw) => now() + (isPartial(raw) ? PARTIAL_MS : DISCOVER_MS[input.kind]),
      );
    },
    /** 平台搜索页列出的类别 */
    categories(
      platform: MusicPlatform,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<unknown>,
    ): Promise<readonly MusicCategory[]> {
      return saved(
        JSON.stringify(['categories', platform]),
        platform,
        signal,
        readMusicCategories,
        load,
        () => now() + CATEGORIES_MS,
      );
    },
    /** 一个类别的页面 */
    category(
      ref: MusicRef,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<unknown>,
    ): Promise<MusicCategoryPage> {
      return saved(
        JSON.stringify(['category', ref.platform, ref.id]),
        ref.platform,
        signal,
        readMusicCategoryPage,
        load,
        () => now() + CATEGORY_MS,
      );
    },
    /** 艺人专辑名单的一页 */
    artistAlbums(
      { ref, cursor }: MusicArtistAlbumsRequest,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<unknown>,
    ): Promise<MusicSearchResult<'album'>> {
      return saved(
        JSON.stringify(['artist-albums', ARTIST_ALBUMS_FORMAT, ref.platform, ref.id, cursor]),
        ref.platform,
        signal,
        readMusicArtistAlbums,
        load,
        () => now() + ARTIST_ALBUMS_MS,
      );
    },
    /** `DAILY_KINDS` 里的几类按账号存到下一个 6:00；其余种类与没有账号时每次都问来源包 */
    personal<K extends MusicPersonalKind>(
      platform: MusicPlatform,
      account: string | null,
      kind: K,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<MusicPersonalResults[K]>,
    ): Promise<MusicPersonalResults[K]> {
      if (account === null || !DAILY_KINDS.includes(kind)) return load(signal);
      return saved(
        JSON.stringify(['personal', platform, account, kind]),
        platform,
        signal,
        (raw) => readMusicPersonal(raw, kind),
        load,
        () => nextDayStart(now()),
      );
    },
    /** 一首曲目的热度与制作名单 */
    facts(
      ref: MusicRef,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<unknown>,
    ): Promise<MusicFacts> {
      return saved(
        JSON.stringify(['facts', ref.platform, ref.id]),
        ref.platform,
        signal,
        readMusicFacts,
        load,
        (raw) => {
          const facts = readMusicFacts(raw);
          const whole = facts && Object.values(facts).every((item) => item !== null);
          return now() + (whole ? FACTS_MS : PARTIAL_MS);
        },
      );
    },
    /** 平台对一首曲目的介绍 */
    about(
      ref: MusicRef,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<unknown>,
    ): Promise<MusicAbout> {
      return saved(
        JSON.stringify(['about', ABOUT_FORMAT, ref.platform, ref.id]),
        ref.platform,
        signal,
        readMusicAbout,
        load,
        (raw) => now() + (readMusicAbout(raw)?.specs === null ? PARTIAL_MS : FACTS_MS),
      );
    },
    /**
     * 只留在内存里，满了丢掉最早存的。只存取完的一页：搜索跟着请求撤销，边打字边搜时撤销的那些不再问上游
     */
    async search<K extends MusicSearchKind>(
      input: MusicSearchRequest & { readonly kind: K },
      load: () => Promise<unknown>,
    ): Promise<MusicSearchResult<K>> {
      const key = JSON.stringify([input.platform, input.kind, input.query, input.cursor]);
      const hit = searches.get(key);
      if (hit && hit.until > now()) return checked(readMusicSearchResult(hit.raw, input.kind));
      const raw = await load();
      const value = checked(readMusicSearchResult(raw, input.kind));
      searches.delete(key);
      searches.set(key, { until: now() + SEARCH_MS, raw });
      for (const old of searches.keys()) if (searches.size > SEARCH_KEPT) searches.delete(old);
      return value;
    },
    /** 登录或平台设置变了：搜索结果里的可播状态可能不同 */
    forgetSearches(): void {
      searches.clear();
    },
    /** 删掉这些平台存着的推荐，连同全部搜索；失败时抛出 */
    remove(platforms: readonly MusicPlatform[]): void {
      searches.clear();
      db.prepare('DELETE FROM answers WHERE platform IN (SELECT value FROM json_each(?))').run(
        JSON.stringify(platforms),
      );
    },
    /** 条数与字节数；读不出时抛出 */
    stats: () => table.stats(),
    /** 删掉全部；删不掉时抛出 */
    clear(): void {
      searches.clear();
      table.clear();
    },
    close(): void {
      lifetime.abort();
      db.close();
    },
  };
}

export type UpstreamCache = ReturnType<typeof openUpstreamCache>;
