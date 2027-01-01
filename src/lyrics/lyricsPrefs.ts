import { atom, type Atom } from 'jotai/vanilla';
import {
  defineConfigPref,
  startConfigPrefs,
  type ConfigPersistence,
  type ConfigPrefFace,
} from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import type { Store } from '../kit/store.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import { LYRICS_SOURCE_IDS, type LyricsSourceId } from './online/lyricsSource.ts';

export const LYRICS_PRIORITY = ['local', 'word', 'line', 'plain'] as const;
export type LyricsPriority = (typeof LYRICS_PRIORITY)[number];
export const WORD_FIRST: readonly LyricsPriority[] = ['word', 'local', 'line', 'plain'];

export function parseLyricsPriority(raw: unknown): LyricsPriority[] | undefined {
  if (!Array.isArray(raw) || raw.length !== LYRICS_PRIORITY.length) return undefined;
  const order = raw.flatMap((value: unknown) => LYRICS_PRIORITY.filter((known) => known === value));
  return new Set(order).size === LYRICS_PRIORITY.length ? order : undefined;
}

const PRIORITY_PREF = defineConfigPref(
  'defaultTheme.lyrics.priority',
  [...LYRICS_PRIORITY],
  parseLyricsPriority,
);
export const LYRICS_PRIORITY_KEY = PRIORITY_PREF.key;

export interface LyricsPrefs {
  readonly order?: readonly LyricsPriority[];
  readonly enabled: boolean;
  /** null 表示尚未选择首次预设；空数组表示不使用任何来源 */
  readonly sources: readonly LyricsSourceId[] | null;
  /** 外文歌要译文，由界面语言与译文显示的设置得出，不单独保存 */
  readonly translated?: boolean;
}

/** 首次开启在线歌词时按界面语言选用的来源与顺序 */
export const defaultLyricsSources = (locale: string): readonly LyricsSourceId[] =>
  locale.toLowerCase().startsWith('zh')
    ? ['qq', 'netease', 'kugou', 'ttmlDb', 'lrclib', 'lrcmux']
    : ['lrclib', 'ttmlDb', 'qq', 'netease', 'kugou', 'lrcmux'];

/**
 * 存档。旧版读到不认识的来源会把整份当作无效，所以 `sources` 只写最早的几家，后来加的排在第几位另存，
 * 没有选时不写：`appleAt` 是不含 QQ 音乐的列表里的位置，认得它的旧版照常读；`qqAt` 是整个列表里的位置
 */
type StoredPrefs = {
  version: 1;
  enabled: boolean;
  sources: LyricsSourceId[] | null;
  appleAt?: number;
  qqAt?: number;
};

const DEFAULT_PREFS: StoredPrefs = { version: 1, enabled: false, sources: null };
const LEGACY_SOURCES = LYRICS_SOURCE_IDS.filter((id) => id !== 'apple' && id !== 'qq');

const inserted = (list: readonly LyricsSourceId[], id: LyricsSourceId, at: number | undefined) =>
  at === undefined ? list : [...list.slice(0, at), id, ...list.slice(at)];

const allSources = ({ sources, appleAt, qqAt }: StoredPrefs): readonly LyricsSourceId[] | null =>
  sources && inserted(inserted(sources, 'apple', appleAt), 'qq', qqAt);

function storedSources(
  all: readonly LyricsSourceId[] | null,
): Pick<StoredPrefs, 'sources' | 'appleAt' | 'qqAt'> {
  if (!all) return { sources: null };
  const qqAt = all.indexOf('qq');
  const others = all.filter((id) => id !== 'qq');
  const appleAt = others.indexOf('apple');
  return {
    sources: others.filter((id) => id !== 'apple'),
    ...(appleAt >= 0 ? { appleAt } : {}),
    ...(qqAt >= 0 ? { qqAt } : {}),
  };
}

const position = (raw: object, key: 'appleAt' | 'qqAt') => {
  const at: unknown = Reflect.get(raw, key);
  return typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 ? { [key]: at } : {};
};

function parsePrefs(raw: unknown): StoredPrefs | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  if (Reflect.get(raw, 'version') !== 1) return undefined;
  const enabled: unknown = Reflect.get(raw, 'enabled');
  const sources: unknown = Reflect.get(raw, 'sources');
  if (typeof enabled !== 'boolean' || (sources !== null && !Array.isArray(sources)))
    return undefined;
  if (
    Array.isArray(sources) &&
    !sources.every((id: unknown) => LEGACY_SOURCES.some((known) => known === id))
  )
    return undefined;
  return {
    version: 1,
    enabled,
    sources:
      sources === null
        ? null
        : [...new Set(sources.flatMap((id: unknown) => LEGACY_SOURCES.filter((s) => s === id)))],
    ...position(raw, 'appleAt'),
    ...position(raw, 'qqAt'),
  };
}

const ONLINE_PREF = defineConfigPref<StoredPrefs>(
  'defaultTheme.online.lyrics',
  DEFAULT_PREFS,
  parsePrefs,
);

export const LYRICS_PREFS_KEY = ONLINE_PREF.key;

export interface LyricsPrefsService {
  readonly pref: Atom<LyricsPrefs>;
  readonly ready: Promise<void>;
  readonly persistence: ConfigPersistence;
  setEnabled(enabled: boolean, locale: string): Promise<boolean>;
  setOrder(order: readonly LyricsPriority[]): Promise<boolean>;
  setSources(sources: readonly LyricsSourceId[]): Promise<boolean>;
  dispose(): void;
}

export const lyricsPrefsKey = serviceKey<LyricsPrefsService>('lyricsPrefs');

export function startLyricsPrefs(
  store: Store,
  host?: ConfigPrefFace,
  writer?: Pick<ConfigWriter, 'set'>,
): LyricsPrefsService {
  const prefs = startConfigPrefs(store, [ONLINE_PREF, PRIORITY_PREF], host, writer);
  return {
    pref: atom((get) => {
      const stored = get(ONLINE_PREF.atom);
      return {
        enabled: stored.enabled,
        sources: allSources(stored),
        order: get(PRIORITY_PREF.atom),
      };
    }),
    ready: prefs.ready,
    persistence: prefs,
    setEnabled(enabled, locale) {
      const current = store.get(ONLINE_PREF.atom);
      const sources = allSources(current) ?? (enabled ? defaultLyricsSources(locale) : null);
      return prefs.set(ONLINE_PREF, { version: 1, enabled, ...storedSources(sources) });
    },
    setOrder: (order) => prefs.set(PRIORITY_PREF, [...order]),
    setSources: (sources) =>
      prefs.set(ONLINE_PREF, {
        version: 1,
        enabled: store.get(ONLINE_PREF.atom).enabled,
        ...storedSources(sources),
      }),
    dispose: prefs.dispose,
  };
}
