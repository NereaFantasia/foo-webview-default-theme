import { fb } from 'foo-webview-sdk/bridge';
import type { ConfigValue } from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import { hostCommand, settle } from '../host/hostCall.ts';
import { recordOf, storedRecord } from '../kit/localPref.ts';
import type { PagePrefStorage } from '../kit/prefStorage.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { MusicClient } from '../playback/musicClient.ts';
import {
  FAVORITE_BATCH_LIMIT,
  FAVORITE_KINDS,
  favoriteKeyOf,
  favoriteKind,
  readFavoriteItem,
  type FavoriteEntry,
  type FavoriteKind,
} from '../server/musicFavorites.ts';

const FORMAT = 'foo-webview-default-theme.settings';
const VERSION = 1;

/** 备份只收主题自己的键；以下几类不是设置，既不导出，导入与恢复默认时也不改动 */
const LOCAL_PREFIX = 'default-theme.';
const NOT_LOCAL_SETTINGS = [
  // 启动、更新与存储自身的运行状态
  'boot.',
  'update.',
  'session.',
  'data.',
  'data-gen.',
  'data-write.',
  // 上次停留的位置，与本机屏幕有关的窗口位置
  'last-page.',
  'resume.',
  'settings-section.',
  'favorites-view.',
  'playback.resume-point.',
  'radio-resume.',
  'autoplay-resume.',
  'mini-window.',
  'mini-position.',
  'mini-panel-origin.',
  // 由播放、账号与已装模块得出的缓存
  'cover-profile.',
  'home.daily-picks.',
  'account-profiles.',
  'music-sources.',
  'music-uninstalled.',
  // 下载队列与记录
  'downloads.',
  // 本机后端的地址与令牌
  'dev-backend.',
  'manual-backend.',
].map((name) => LOCAL_PREFIX + name);
const CONFIG_PREFIX = 'defaultTheme.';
const NOT_CONFIG_SETTINGS = [
  // 各曲目的默认歌词与时间校正
  'lyrics.track.',
  'searchHistory',
  'playback.source',
  'infoCenter.dismissed',
  'changelog.seen',
  'onboarding.record',
  // 备份文件可能交给别人，不带密钥，也不让对方因此换到每日构建
  'online.lastfmKey',
  'update.channel',
].map((name) => CONFIG_PREFIX + name);
/** 用户自己建立的内容，恢复默认时保留 */
const USER_CONTENT = [
  'default-theme.home-pins.',
  'defaultTheme.home.channels',
  'defaultTheme.artists.tidyIgnored',
  'defaultTheme.genres.tidyIgnored',
];

const startsWithAny = (key: string, prefixes: readonly string[]) =>
  prefixes.some((prefix) => key.startsWith(prefix));
const isLocalSetting = (key: string) =>
  key.startsWith(LOCAL_PREFIX) && !startsWithAny(key, NOT_LOCAL_SETTINGS);
const isConfigSetting = (key: string) =>
  key.startsWith(CONFIG_PREFIX) && !startsWithAny(key, NOT_CONFIG_SETTINGS);
const isUserContent = (key: string) => startsWithAny(key, USER_CONTENT);

/** `JSON.parse` 的结果去掉类型信息后仍是 JSON 值 */
const isConfigValue = (value: unknown): value is ConfigValue => value !== undefined;

interface Settings {
  readonly local: ReadonlyMap<string, string>;
  readonly config: ReadonlyMap<string, ConfigValue>;
}

export interface SettingsBackup extends Settings {
  readonly favorites: readonly FavoriteEntry[];
  /** 文件里读不出的收藏项数 */
  readonly unreadableFavorites: number;
}

function readFavorite(raw: unknown): FavoriteEntry | null {
  const { kind: name, item: snapshot, addedAt } = recordOf(raw);
  const kind = favoriteKind(name);
  const item = kind && readFavoriteItem(kind, snapshot);
  return kind && item && typeof addedAt === 'number' && Number.isSafeInteger(addedAt)
    ? { kind, item, addedAt }
    : null;
}

/** 读备份文件的内容；不是备份或版本不认得时为 null。不属于设置的键忽略，各项取值由使用它的一方校验 */
export function parseSettingsBackup(text: string): SettingsBackup | null {
  const file = storedRecord(text);
  if (file.format !== FORMAT || file.version !== VERSION) return null;
  const local = new Map<string, string>();
  for (const [key, value] of Object.entries(recordOf(file.local)))
    if (isLocalSetting(key) && typeof value === 'string') local.set(key, value);
  const config = new Map<string, ConfigValue>();
  for (const [key, value] of Object.entries(recordOf(file.config)))
    if (isConfigSetting(key) && isConfigValue(value)) config.set(key, value);
  const saved: readonly unknown[] = Array.isArray(file.favorites) ? file.favorites : [];
  const favorites = saved.map(readFavorite).filter((entry) => entry !== null);
  return { local, config, favorites, unreadableFavorites: saved.length - favorites.length };
}

export interface SettingsBackupFace {
  config: Pick<typeof fb.config, 'getAll'>;
  dialog: Pick<typeof fb.dialog, 'openFile' | 'saveFile'>;
  file: Pick<typeof fb.file, 'read' | 'write'>;
}

export interface SettingsBackupDeps {
  readonly prefs: Pick<
    PagePrefStorage,
    'available' | 'entries' | 'setItem' | 'removeItem' | 'settled' | 'saveState'
  >;
  readonly config: Pick<ConfigWriter, 'set' | 'remove'>;
  readonly music: Pick<MusicClient, 'status' | 'favoriteList' | 'addFavorites'>;
  readonly now?: () => Date;
}

export interface SettingsBackupService {
  /** 偏好存储可以写。为假时只能导出 */
  readonly writable: boolean;
  /** 选位置并写出备份。`partial` 是本地收藏没读出来，文件里只有设置 */
  save(fileType: string): Promise<'saved' | 'partial' | 'canceled' | 'failed'>;
  /** 选一份备份并读出来，不改任何设置 */
  open(fileType: string): Promise<SettingsBackup | 'canceled' | 'unreadable' | 'invalid'>;
  /**
   * 用备份替换现有的设置，备份里没有的恢复默认；本地收藏只添加。答没能加入的收藏项数，设置有一项没写成时答 null
   * 各服务仍持有旧值，写完要重新载入页面
   */
  restore(backup: SettingsBackup): Promise<number | null>;
  /** 全部设置恢复默认，用户自己建立的内容保留。答是否都写成了；写完要重新载入页面 */
  reset(): Promise<boolean>;
}

export function createSettingsBackup(
  { prefs, config, music, now = () => new Date() }: SettingsBackupDeps,
  host: SettingsBackupFace = fb,
): SettingsBackupService {
  async function currentConfig(): Promise<Map<string, ConfigValue> | null> {
    const answer = await settle(() => host.config.getAll());
    if (!answer || answer.success === false) return null;
    return new Map(Object.entries(answer.items).filter(([key]) => isConfigSetting(key)));
  }

  const currentLocal = () => new Map([...prefs.entries()].filter(([key]) => isLocalSetting(key)));

  async function readFavorites(): Promise<FavoriteEntry[]> {
    const found: FavoriteEntry[] = [];
    for (const kind of FAVORITE_KINDS) {
      let cursor: string | null = null;
      do {
        const page = await readPage(kind, cursor);
        found.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor !== null);
    }
    return found;
  }

  const readPage = (kind: FavoriteKind, cursor: string | null) =>
    music.favoriteList({ kind, cursor });

  /** 先移除再写入：同一项设置的新旧两种格式并存时，读取的一方以后写的为准 */
  async function replace(next: Settings, kept: (key: string) => boolean): Promise<boolean> {
    const stored = await currentConfig();
    if (!stored) return false;
    for (const key of stored.keys())
      if (!next.config.has(key) && !kept(key) && !(await config.remove(key)).success) return false;
    for (const [key, value] of next.config) {
      if (JSON.stringify(stored.get(key)) === JSON.stringify(value)) continue;
      if (!(await config.set(key, value)).success) return false;
    }
    const written: string[] = [];
    const existing = currentLocal();
    for (const key of existing.keys())
      if (!next.local.has(key) && !kept(key)) {
        prefs.removeItem(key);
        written.push(key);
      }
    for (const [key, value] of next.local)
      if (existing.get(key) !== value) {
        prefs.setItem(key, value);
        written.push(key);
      }
    await prefs.settled();
    return written.every((key) => prefs.saveState(key)?.status === 'saved');
  }

  /** 加入收藏，答没能加入的项数。收藏时间由后端按加入的时刻记，从旧到新加入以保留先后 */
  async function addFavorites(entries: readonly FavoriteEntry[]): Promise<number> {
    if (entries.length === 0) return 0;
    const status = await music.status().catch(() => null);
    const platforms = new Set(
      status?.sources
        .filter((source) => source.capabilities.tracks)
        .map(({ platform }) => platform),
    );
    const unique = new Map(
      entries
        .filter(({ item }) => platforms.has(item.ref.platform))
        .sort((a, b) => a.addedAt - b.addedAt)
        .map((entry) => [favoriteKeyOf(entry.kind, entry.item.ref), entry]),
    );
    let added = 0;
    for (const kind of FAVORITE_KINDS) {
      const items = [...unique.values()].filter((entry) => entry.kind === kind);
      for (let at = 0; at < items.length; at += FAVORITE_BATCH_LIMIT) {
        const batch = items.slice(at, at + FAVORITE_BATCH_LIMIT).map(({ item }) => item);
        added += await music.addFavorites({ kind, items: batch }).then(
          () => batch.length,
          () => 0,
        );
      }
    }
    return entries.length - added;
  }

  return {
    writable: prefs.available,
    async save(fileType) {
      const day = now();
      const stamp = [day.getFullYear(), day.getMonth() + 1, day.getDate()]
        .map((part) => String(part).padStart(2, '0'))
        .join('');
      const target = await settle(() =>
        host.dialog.saveFile({
          defaultName: `default-theme-settings-${stamp}.json`,
          filters: [{ name: fileType, extensions: ['json'] }],
        }),
      );
      if (!target || target.success === false) return 'failed';
      if (target.canceled || !target.filePath) return 'canceled';
      const stored = await currentConfig();
      if (!stored) return 'failed';
      const favorites = await readFavorites().catch(() => null);
      const text = JSON.stringify(
        {
          format: FORMAT,
          version: VERSION,
          local: Object.fromEntries(currentLocal()),
          config: Object.fromEntries(stored),
          ...(favorites ? { favorites } : {}),
        },
        null,
        2,
      );
      if (!(await hostCommand(() => host.file.write(target.filePath, text, { atomic: true }))))
        return 'failed';
      return favorites ? 'saved' : 'partial';
    },
    async open(fileType) {
      const chosen = await settle(() =>
        host.dialog.openFile({
          multiple: false,
          filters: [{ name: fileType, extensions: ['json'] }],
        }),
      );
      if (!chosen || chosen.success === false) return 'unreadable';
      const path = chosen.canceled ? undefined : chosen.filePaths[0];
      if (!path) return 'canceled';
      const file = await settle(() => host.file.read(path));
      if (!file || file.success === false) return 'unreadable';
      return parseSettingsBackup(file.content) ?? 'invalid';
    },
    async restore(backup) {
      if (!(await replace(backup, () => false))) return null;
      return backup.unreadableFavorites + (await addFavorites(backup.favorites));
    },
    reset: () => replace({ local: new Map(), config: new Map() }, isUserContent),
  };
}

export const settingsBackupKey = serviceKey<SettingsBackupService>('settingsBackup');
