import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';
import type { LyricsTarget } from './lyricsService.ts';
import type { LyricLine, LyricWord } from '@applemusic-like-lyrics/core';
import { atom, type Atom } from 'jotai/vanilla';
import {
  defineConfigPref,
  registerConfigPersistence,
  type ConfigSaveState,
  startConfigPrefs,
  type ConfigPersistence,
  type ConfigPrefFace,
} from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { StoreUsage } from '../server/storeUsage.ts';
import { plainContent, type LyricsContent } from './lyricsText.ts';
import {
  LYRICS_SOURCE_IDS,
  type LyricsCandidate,
  type LyricsSourceId,
} from './online/lyricsSource.ts';
import type { MatchResult } from './online/lyricsMatch.ts';

/** 歌词从哪里来：本地两种，或某个在线歌词库 */
export type LyricsSourceName = 'file' | 'embedded' | LyricsSourceId;

export interface LyricsReady {
  readonly status: 'ready';
  readonly key: string;
  readonly source: LyricsSourceName;
  readonly content: LyricsContent;
  /** 隐藏制作名单之前的歌词，没有隐藏时不给 */
  readonly original?: LyricsContent;
  readonly sourcePath?: string;
  readonly candidate?: LyricsCandidate;
  readonly match?: MatchResult;
}

const field = (raw: unknown, key: string): unknown =>
  raw && typeof raw === 'object' ? Reflect.get(raw, key) : undefined;
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function word(raw: unknown): LyricWord | null {
  const startTime = field(raw, 'startTime');
  const endTime = field(raw, 'endTime');
  const text = field(raw, 'word');
  if (!finite(startTime) || !finite(endTime) || typeof text !== 'string') return null;
  const romanWord = field(raw, 'romanWord');
  const obscene = field(raw, 'obscene');
  const ruby = field(raw, 'ruby');
  if (
    ruby !== undefined &&
    (!Array.isArray(ruby) || ruby.some((item: unknown) => field(item, 'ruby') !== undefined))
  )
    return null;
  const parsedRuby = Array.isArray(ruby) ? ruby.map((item: unknown) => word(item)) : undefined;
  if (parsedRuby?.some((item) => !item)) return null;
  return {
    startTime,
    endTime,
    word: text,
    ...(typeof romanWord === 'string' ? { romanWord } : {}),
    ...(typeof obscene === 'boolean' ? { obscene } : {}),
    ...(parsedRuby ? { ruby: parsedRuby.filter((item) => item !== null) } : {}),
  };
}

function line(raw: unknown): LyricLine | null {
  const words = field(raw, 'words');
  const startTime = field(raw, 'startTime');
  const endTime = field(raw, 'endTime');
  const translatedLyric = field(raw, 'translatedLyric');
  const romanLyric = field(raw, 'romanLyric');
  const isBG = field(raw, 'isBG');
  const isDuet = field(raw, 'isDuet');
  if (
    !Array.isArray(words) ||
    !finite(startTime) ||
    !finite(endTime) ||
    typeof translatedLyric !== 'string' ||
    typeof romanLyric !== 'string' ||
    typeof isBG !== 'boolean' ||
    typeof isDuet !== 'boolean'
  )
    return null;
  const parsed = words.map((item: unknown) => word(item));
  if (parsed.some((item) => !item)) return null;
  return {
    startTime,
    endTime,
    translatedLyric,
    romanLyric,
    isBG,
    isDuet,
    words: parsed.filter((item) => item !== null),
  };
}

/** 存档保留逐字、译文、音译、注音与人声角色，不经过文本格式转换 */
export function readSavedLyrics(text: string): LyricsReady | null {
  try {
    return readSavedLyricsValue(JSON.parse(text));
  } catch {
    return null;
  }
}

/** 已解析成对象的存档；联网取到的歌词写进缓存前后也走这套校验 */
export function readSavedLyricsValue(raw: unknown): LyricsReady | null {
  const key = field(raw, 'key');
  const source = ['file', 'embedded', ...LYRICS_SOURCE_IDS].find(
    (id) => id === field(raw, 'source'),
  );
  const body = field(raw, 'content');
  const lines = field(body, 'lines');
  if (typeof key !== 'string' || !source || !Array.isArray(lines)) return null;
  let content: LyricsContent;
  if (field(body, 'kind') === 'plain' && lines.every((item: unknown) => typeof item === 'string')) {
    // 早先存下的纯文本可能含有未整理的行，读取时重新整理
    const plain = plainContent(lines.join('\n'));
    if (!plain) return null;
    content = plain;
  } else if (field(body, 'kind') === 'synced') {
    const parsed = lines.map((item: unknown) => line(item));
    if (parsed.some((item) => !item)) return null;
    content = { kind: 'synced', lines: parsed.filter((item) => item !== null) };
  } else return null;
  const knownSource = LYRICS_SOURCE_IDS.find((id) => id === source);
  const sourcePath = field(raw, 'sourcePath');
  return {
    status: 'ready',
    key,
    source: knownSource ?? (source === 'file' ? 'file' : 'embedded'),
    content,
    ...(typeof sourcePath === 'string' ? { sourcePath } : {}),
  };
}

/** 内容本身参与版本身份；来源返回同一编号的新正文不会继承旧校正 */
export function lyricsVersion(lyrics: LyricsReady): string {
  const { content } = lyrics;
  return JSON.stringify([
    lyrics.source,
    content.kind,
    content.kind === 'plain'
      ? content.lines
      : content.lines.map((line) => [
          line.startTime,
          line.endTime,
          line.isBG,
          line.isDuet,
          line.translatedLyric,
          line.romanLyric,
          line.words.map((word) => [
            word.startTime,
            word.endTime,
            word.word,
            word.romanWord ?? null,
            word.obscene ?? null,
            word.ruby?.map((ruby) => [ruby.startTime, ruby.endTime, ruby.word]) ?? null,
          ]),
        ]),
  ]);
}

const ENTRY_LIMIT = 16;
const KEY_PREFIX = 'defaultTheme.lyrics.track.';
/** 存档合计的上限，字节，按各条记录 JSON 的 UTF-8 长度计 */
export const LYRICS_ARCHIVE_LIMIT = 20 * 1024 * 1024;
const EMPTY = { selected: '', offsets: {} as Record<string, number> };
const encoder = new TextEncoder();
const sizeOf = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

export interface LyricsArchiveFace extends ConfigPrefFace {
  config: Pick<typeof fb.config, 'get' | 'set' | 'getAll'>;
}
function parseRecord(raw: unknown) {
  const selected = field(raw, 'selected');
  const saved = field(raw, 'offsets');
  if (
    typeof selected !== 'string' ||
    (selected && !readSavedLyrics(selected)) ||
    !saved ||
    typeof saved !== 'object' ||
    Array.isArray(saved)
  )
    return undefined;
  const offsets: Record<string, number> = {};
  for (const [key, value] of Object.entries(saved))
    if (finite(value) && Math.abs(value) <= 600)
      Object.defineProperty(offsets, key, { value, enumerable: true });
  return { selected, offsets };
}

/**
 * 每首曲目独立存档，晚到的初读和写入不影响其他曲目的选择。手选的歌词合计到 `LYRICS_ARCHIVE_LIMIT` 后不再写入新的，
 * 已存的不淘汰，由用户在设置里清除；只调偏移的记录不受上限限制
 */
export function startLyricsArchive(
  store: Store,
  track: Atom<LyricsTarget | null>,
  host: LyricsArchiveFace,
  writer: Pick<ConfigWriter, 'set' | 'remove'>,
) {
  function create(key: string) {
    const pref = defineConfigPref(`${KEY_PREFIX}${encodeURIComponent(key)}`, EMPTY, parseRecord);
    let readable = false;
    const face: ConfigPrefFace = {
      ...host,
      config: {
        ...host.config,
        async get(name) {
          const answer = await settle(() => host.config.get(name));
          if (!answer) throw new Error('歌词存档读取失败');
          readable =
            answer.success !== false && (!answer.found || parseRecord(answer.value) !== undefined);
          return answer;
        },
      },
    };
    const persistence = startConfigPrefs(store, [pref], face, writer);
    const draft = atom<typeof EMPTY | null>(null);
    const value = atom((get) => get(draft) ?? get(pref.atom));
    const changes: ((value: typeof EMPTY) => typeof EMPTY)[] = [];
    const blocked = atom<ReadonlyMap<string, ConfigSaveState>>((get) =>
      get(draft) === null
        ? new Map()
        : new Map([[pref.key, { status: 'failed', reason: 'unavailable' }]]),
    );
    let retrying: Promise<boolean> | null = null;
    async function retryOnce() {
      if (store.get(draft) === null) return persistence.retry(pref.key);
      const answer = await settle(() => host.config.get(pref.key));
      if (disposed || !answer || answer.success === false) return false;
      const saved = answer.found ? parseRecord(answer.value) : EMPTY;
      if (!saved) return false;
      const merged = changes.reduce((value, change) => change(value), saved);
      changes.length = 0;
      readable = true;
      const result = persistence.set(pref, merged);
      store.set(draft, null);
      return result;
    }
    function retry() {
      retrying ??= retryOnce().finally(() => {
        retrying = null;
      });
      return retrying;
    }
    const unregister = registerConfigPersistence(store, { state: blocked, retry });
    const state = atom((get) => new Map([...get(persistence.state), ...get(blocked)]));
    /** 进行中的 `save` 数。写入等初读期间条目状态仍是 idle，淘汰只能靠它判断条目在忙 */
    let saving = 0;
    return {
      pref,
      persistence,
      value,
      state,
      retry,
      idle() {
        if (saving > 0) return false;
        for (const item of store.get(state).values())
          if (item.status === 'pending' || item.status === 'failed') return false;
        return true;
      },
      /** `admit` 拿到读回的记录，答假时不写 */
      async save(
        change: (value: typeof EMPTY) => typeof EMPTY,
        admit?: (before: typeof EMPTY) => Promise<boolean>,
      ) {
        saving += 1;
        try {
          await persistence.ready;
          if (disposed) return false;
          if (admit && !(await admit(store.get(value)))) return false;
          if (disposed) return false;
          if (!readable) {
            changes.push(change);
            store.set(draft, change(store.get(value)));
            return false;
          }
          return await persistence.set(pref, change(store.get(value)));
        } finally {
          saving -= 1;
        }
      },
      dispose() {
        unregister();
        persistence.dispose();
      },
    };
  }
  /** 按最近使用的先后排列。淘汰只丢内存里的条目，存档仍在宿主 config，回到那首时重读 */
  const entries = new Map<string, ReturnType<typeof create>>();
  const all = atom<readonly ReturnType<typeof create>[]>([]);
  const current = atom<ReturnType<typeof create> | null>(null);
  const full = atom(false);
  let disposed = false;
  /** 存档合计的字节数；第一次手选时整份读一次 config，之后按写入累加。读不出时为 null，下次再读 */
  let used: number | null = null;
  let measuring: Promise<number | null> | null = null;

  /** 读整份 config，数出存档的条数与字节数 */
  async function measure(): Promise<StoreUsage> {
    const answer = await settle(() => host.config.getAll());
    if (!answer || answer.success === false) throw new Error('歌词存档读取失败');
    let count = 0;
    let bytes = 0;
    for (const [key, value] of Object.entries(answer.items))
      if (key.startsWith(KEY_PREFIX)) {
        count += 1;
        bytes += sizeOf(value);
      }
    used = bytes;
    return { count, bytes };
  }

  function usedBytes(): Promise<number | null> {
    if (used !== null) return Promise.resolve(used);
    measuring ??= measure()
      .then(({ bytes }) => bytes)
      .catch(() => null)
      .finally(() => {
        measuring = null;
      });
    return measuring;
  }

  /** 淘汰最久没用的条目。条目写入未完成或失败待重试时不淘汰，失败提示和重试入口都在条目上 */
  function evict(keep: ReturnType<typeof create>): boolean {
    let evicted = false;
    for (const [key, entry] of entries) {
      if (entries.size <= ENTRY_LIMIT) break;
      if (entry === keep || !entry.idle()) continue;
      entries.delete(key);
      entry.dispose();
      evicted = true;
    }
    return evicted;
  }
  function follow() {
    const target = store.get(track);
    const key = target
      ? target.local
        ? target.key
        : JSON.stringify([target.key, target.query])
      : undefined;
    if (!key) {
      store.set(current, null);
      return;
    }
    const known = entries.get(key);
    const entry = known ?? create(key);
    entries.delete(key);
    entries.set(key, entry);
    store.set(current, entry);
    if (evict(entry) || !known) store.set(all, [...entries.values()]);
  }
  const off = store.sub(track, follow);
  follow();
  const record = atom((get) => {
    const entry = get(current);
    return entry ? get(entry.value) : EMPTY;
  });
  const persistence: ConfigPersistence = {
    state: atom((get) => new Map(get(all).flatMap((entry) => [...get(entry.state)]))),
    async retry(key) {
      return entries.size > 0
        ? (
            await Promise.all(
              [...entries.values()]
                .filter((entry) => entry.pref.key === key)
                .map((entry) => entry.retry()),
            )
          ).some(Boolean)
        : false;
    },
    async settled() {
      await Promise.all([...entries.values()].map((entry) => entry.persistence.settled()));
    },
  };
  /** `limited` 的写入先核对上限：超出时不写，记下已满。数不出占用时照常写 */
  async function update(
    key: string,
    change: (value: typeof EMPTY) => typeof EMPTY,
    limited = false,
  ) {
    const entry = store.get(track)?.key === key ? store.get(current) : null;
    if (disposed || !entry) return false;
    if (!limited) return entry.save(change);
    let growth = 0;
    const saved = await entry.save(change, async (before) => {
      growth = sizeOf(change(before)) - sizeOf(before);
      const total = await usedBytes();
      if (total === null || total + growth <= LYRICS_ARCHIVE_LIMIT) return true;
      store.set(full, true);
      return false;
    });
    if (saved && used !== null) used += growth;
    return saved;
  }

  /** 丢掉内存里的全部条目，当前曲目的条目重新从 config 读 */
  function reload() {
    for (const entry of entries.values()) entry.dispose();
    entries.clear();
    store.set(all, []);
    follow();
  }
  const selectedText = atom((get) => get(record).selected);
  return {
    record,
    persistence,
    selected: atom((get) => readSavedLyrics(get(selectedText))),
    select(key: string, lyrics: LyricsReady | null) {
      return update(
        key,
        (value) => ({ ...value, selected: lyrics ? JSON.stringify(lyrics) : '' }),
        lyrics !== null,
      );
    },
    setOffset(key: string, version: string, offset: number) {
      if (!Number.isFinite(offset)) return Promise.resolve(false);
      return update(key, (value) => ({
        ...value,
        offsets: { ...value.offsets, [version]: Math.min(600, Math.max(-600, offset)) },
      }));
    },
    /** 手选的歌词到了上限、这一次没有存下；界面提示过后调 `dismissFull` */
    full,
    dismissFull: () => store.set(full, false),
    /** 存档的条数与字节数；读不出 config 时抛出 */
    usage: measure,
    /** 删掉全部曲目的存档，正在播放的曲目回到自动匹配的歌词。有删不掉的键时抛出，已删的不恢复 */
    async clear() {
      const answer = await settle(() => host.config.getAll());
      if (!answer || answer.success === false) throw new Error('歌词存档读取失败');
      const results = await Promise.all(
        Object.keys(answer.items)
          .filter((key) => key.startsWith(KEY_PREFIX))
          .map((key) => writer.remove(key)),
      );
      used = null;
      if (!disposed) reload();
      if (results.some((result) => !result.success)) throw new Error('歌词存档清除失败');
      used = 0;
    },
    dispose() {
      disposed = true;
      off();
      for (const entry of entries.values()) entry.dispose();
    },
  };
}

export type LyricsArchive = ReturnType<typeof startLyricsArchive>;

export const lyricsArchiveKey = serviceKey<LyricsArchive>('lyricsArchive');
