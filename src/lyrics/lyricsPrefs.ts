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
}

/**
 * 存档。旧版读到不认识的来源会把整份当作无效，所以 `sources` 只写旧版认得的几家，
 * Apple Music 排在第几位另存在 `appleAt`，没有选它时不写
 */
type StoredPrefs = {
  version: 1;
  enabled: boolean;
  sources: LyricsSourceId[] | null;
  appleAt?: number;
};

const DEFAULT_PREFS: StoredPrefs = { version: 1, enabled: false, sources: null };
const LEGACY_SOURCES = LYRICS_SOURCE_IDS.filter((id) => id !== 'apple');

const withApple = ({ sources, appleAt }: StoredPrefs): readonly LyricsSourceId[] | null =>
  sources && appleAt !== undefined
    ? [...sources.slice(0, appleAt), 'apple', ...sources.slice(appleAt)]
    : sources;

function storedSources(
  all: readonly LyricsSourceId[] | null,
): Pick<StoredPrefs, 'sources' | 'appleAt'> {
  const at = all?.indexOf('apple') ?? -1;
  return {
    sources: all && all.filter((id) => id !== 'apple'),
    ...(at >= 0 ? { appleAt: at } : {}),
  };
}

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
  const appleAt: unknown = Reflect.get(raw, 'appleAt');
  return {
    version: 1,
    enabled,
    sources:
      sources === null
        ? null
        : [...new Set(sources.flatMap((id: unknown) => LEGACY_SOURCES.filter((s) => s === id)))],
    ...(typeof appleAt === 'number' && Number.isSafeInteger(appleAt) && appleAt >= 0
      ? { appleAt }
      : {}),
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
        sources: withApple(stored),
        order: get(PRIORITY_PREF.atom),
      };
    }),
    ready: prefs.ready,
    persistence: prefs,
    setEnabled(enabled, locale) {
      const current = store.get(ONLINE_PREF.atom);
      const sources =
        withApple(current) ??
        (enabled
          ? locale.toLowerCase().startsWith('zh')
            ? (['netease', 'kugou', 'ttmlDb', 'lrclib', 'lrcmux'] as const)
            : (['lrclib', 'ttmlDb', 'netease', 'kugou', 'lrcmux'] as const)
          : null);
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
