import type { ConfigWriter } from './configWrite.ts';
import type { ConfigGetVersionInfoSuccess } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import {
  defineConfigPref,
  startConfigPrefs,
  configSaveFailuresAtom,
  type ConfigPersistence,
  type ConfigPrefFace,
} from './configPref.ts';
import { onMissingMethod, settle } from './hostCall.ts';
import {
  diagnosticsOf,
  REQUIRED_HOST_VERSION,
  versionAtLeast,
  type Diagnostics,
} from './hostInfo.ts';
import { waitForHost } from './waitForHost.ts';
import type { MessageKey } from '../i18n/en.ts';
import type { TranslateParams } from '../i18n/translate.ts';
import type { Store } from '../kit/store.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import {
  prefSaveStatesAtom,
  prefStorageAvailableAtom,
  type PagePrefStorage,
} from '../kit/prefStorage.ts';

/**
 * 消息中心汇总要用户知道或处理的持续状态，同一种只出一条；操作的结果走右下角的通知，不进这里
 *
 * 消息由当前状态算出，问题解决后自动消失。级别从高到低：
 * - `blocking`：组件版本过低、连不上宿主等，主题的功能不完整，另出横幅
 * - `update`：主题、组件或在线音乐模块有可以接着操作的更新
 * - `warning`：出了问题，多数要用户处理
 * - `reminder`：可以忽略
 */
export interface InfoCenterFace extends ConfigPrefFace {
  config: Pick<typeof fb.config, 'get' | 'set' | 'getVersionInfo'>;
}

export const BLOCKING_KINDS = [
  'hostTooOld',
  'hostVersionUnreadable',
  'hostUnreachable',
  'hostMethodMissing',
] as const;
export const REMINDER_KINDS = [
  'playbackFollowsCursor',
  'playcountMissing',
  'atmosComponentMissing',
  'libraryNotConfigured',
  'windowEffectsLimited',
] as const;
export type BlockingKind = (typeof BLOCKING_KINDS)[number];
/** 能「不再提示」的种类，也是宿主 config 里记「不再提示」的键名，改名要迁移数据 */
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/** 各级里的先后也是显示的先后 */
const KINDS = {
  blocking: BLOCKING_KINDS,
  update: [
    'updateReady',
    'updateAvailable',
    'updatePlugin',
    'pluginAvailable',
    'moduleReady',
    'moduleAvailable',
  ],
  warning: [
    'pluginUnrepaired',
    'pluginFailed',
    'startupUnconfirmed',
    'backendUnavailable',
    'preferenceStorageUnavailable',
    'preferencesUnsaved',
    'listenHistoryUnsaved',
    'loginExpired',
    'downloadsPaused',
    'downloadsPartlyPaused',
    'updateStateBroken',
    'updateFilesBroken',
    'updateFailed',
    'updateManual',
  ],
  reminder: ['updateShared', ...REMINDER_KINDS],
} as const;
export type InfoLevel = keyof typeof KINDS;
export type InfoKind = (typeof KINDS)[InfoLevel][number];
/** 从最重要的排起 */
export const INFO_LEVELS = ['blocking', 'update', 'warning', 'reminder'] as const;
/** 没有可做的操作、看过即可的种类：本次运行看过一次就不再为它出信息键 */
const READ_ONCE: ReadonlySet<InfoKind> = new Set([
  ...KINDS.reminder,
  'pluginFailed',
  'listenHistoryUnsaved',
]);
const ORDER = INFO_LEVELS.flatMap((level) => {
  const kinds: readonly InfoKind[] = KINDS[level];
  return kinds.map((kind) => ({ kind, level }));
});

/** 这一条的说明不用该种类的缺省文案时，写在 `detail` */
interface NoticeText {
  readonly detail?: MessageKey;
}
/**
 * 更新服务要用户处理的状态。`updatePlugin` 的 `required` 是最低版本号，不含 `>=`；`updateFailed` 的 `reason`
 * 是已译好的原因
 */
export type UpdateNotice = NoticeText &
  (
    | { readonly kind: 'updateReady'; readonly version: string }
    | { readonly kind: 'updateAvailable'; readonly version: string; readonly title: string }
    | { readonly kind: 'updatePlugin'; readonly latest: string; readonly required: string }
    | { readonly kind: 'updateFailed'; readonly reason: string }
    | {
        readonly kind: 'updateManual' | 'updateShared' | 'updateStateBroken' | 'updateFilesBroken';
      }
  );
export interface UpdateFeedback {
  readonly backend?: Pick<StartupConfirmationFeedback, 'failed' | 'retry'>;
  readonly notice: Atom<UpdateNotice | null>;
  /** 最近一次检查或下载为什么没成，已译好；还会自动重试的也算。没有失败时为 null */
  readonly failure: Atom<string | null>;
  restart(): Promise<boolean>;
  check(): Promise<void>;
  install(): Promise<void>;
  reset(): Promise<void>;
  showChangelog(): void;
  /** 打开设置里的在线音乐模块卡 */
  showModules(): void;
}

/** 其他服务的状态换成的消息，由装配层换好传进来 */
export interface SourcedNotice extends NoticeText {
  readonly kind:
    | 'moduleReady'
    | 'moduleAvailable'
    | 'pluginAvailable'
    | 'pluginFailed'
    | 'pluginUnrepaired'
    | 'loginExpired'
    | 'downloadsPaused'
    | 'downloadsPartlyPaused';
  readonly params?: TranslateParams;
}

export interface StartupConfirmationFeedback {
  readonly failed: Atom<boolean>;
  retry(): Promise<void>;
  /** 启动等待层收起时兑现，信息键与横幅等它之后才出；不给时不等 */
  readonly shown?: Promise<void>;
}
const startupFailureAtom = atom<Atom<boolean>>(atom(false));
const updateNoticeAtom = atom<Atom<UpdateNotice | null>>(atom(null));
const updateFailureAtom = atom<Atom<string | null>>(atom(null));
const backendFailureAtom = atom<Atom<boolean>>(atom(false));

export interface WindowEffectsFeedback {
  readonly notice: Atom<'windows10' | 'unknown' | 'failed' | null>;
  readonly diagnostics: Atom<string>;
}
const windowEffectsAtom = atom<WindowEffectsFeedback | null>(null);

const retryingPreferencesAtom = atom(false);
export const preferenceSaveSummaryAtom = atom((get) => ({
  failed:
    get(configSaveFailuresAtom).length +
    (get(prefStorageAvailableAtom)
      ? [...get(prefSaveStatesAtom).values()].filter((state) => state.status === 'failed').length
      : 0),
  unavailable: !get(prefStorageAvailableAtom),
  retrying: get(retryingPreferencesAtom),
}));

/**
 * 各种提醒此刻成不成立。条件出自媒体库、播放统计、收听记录、播放设置与正在播放的文件，由装配层传进来，消息中心只管去重、
 * 排序与「不再提示」
 */
export type ReminderSources = Readonly<
  Record<
    Exclude<
      ReminderKind,
      'windowEffectsLimited' | 'atmosComponentMissing' | 'playbackFollowsCursor'
    >,
    Atom<boolean>
  >
> & {
  /** foobar2000 的「播放跟随光标」开着；没有读到时为 null */
  readonly playbackFollowsCursor?: Atom<boolean | null>;
  /** 播放过本地全景声文件，且没装能渲染它的组件 */
  readonly atmosComponentMissing?: Atom<boolean>;
  /** 收听记录没有落盘。不提供「不再提示」 */
  readonly listenHistoryUnsaved?: Atom<boolean>;
  readonly notices?: Atom<readonly SourcedNotice[]>;
};

const NO_REMINDERS: ReminderSources = {
  playcountMissing: atom(false),
  libraryNotConfigured: atom(false),
};
const sourcesAtom = atom<ReminderSources>(NO_REMINDERS);

export interface InfoMessage extends NoticeText {
  readonly kind: InfoKind;
  readonly level: InfoLevel;
  /**
   * 给界面拼文案的参数。hostTooOld 带 `version`（此刻的组件版本）与 `required`；hostMethodMissing 认出了
   * 方法名时带 `methods`（逗号分隔），一个都没认出时不带。preferencesUnsaved 带未保存项数 `count`
   */
  readonly params: TranslateParams;
  /** 从消息中心发起的操作还没有结果 */
  readonly busy?: true;
  /** 刚才那次操作没成，`detail` 写的是结果 */
  readonly failed?: true;
}

type HostCheck =
  | { readonly state: 'checking' | 'absent' | 'unreachable' | 'unreadable' }
  | { readonly state: 'read'; readonly info: ConfigGetVersionInfoSuccess };

interface MissingMethods {
  readonly seen: boolean;
  /** 认出的方法名，按先后，不重复 */
  readonly methods: readonly string[];
}

/** 写成 type 而不是 interface：要直接存进 config。值是点「不再提示」时的插件版本 */
type DismissedReminders = { readonly [K in ReminderKind]?: string };

function parseDismissed(raw: unknown): DismissedReminders | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const dismissed: { [K in ReminderKind]?: string } = {};
  for (const kind of REMINDER_KINDS) {
    const version: unknown = Reflect.get(raw, kind);
    if (typeof version === 'string') dismissed[kind] = version;
  }
  return dismissed;
}

const DISMISSED = defineConfigPref<DismissedReminders>(
  'defaultTheme.infoCenter.dismissed',
  {},
  parseDismissed,
);

const CHECKING: HostCheck = { state: 'checking' };
const NO_MISSING: MissingMethods = { seen: false, methods: [] };
const checkAtom = atom<HostCheck>(CHECKING);
const missingAtom = atom<MissingMethods>(NO_MISSING);
/** 本次运行关掉了横幅的种类，不落盘 */
const closedAtom = atom<ReadonlySet<InfoKind>>(new Set<InfoKind>());
/** 本次运行看过的 `READ_ONCE` 种类，不落盘 */
const seenAtom = atom<ReadonlySet<InfoKind>>(new Set<InfoKind>());
/** 启动等待层收起了没有 */
const shownAtom = atom(false);
/** 从消息中心发起、还没有结果的操作，存着发起时的那一条：途中来源不再报它，也照原样留着 */
const pendingAtom = atom<ReadonlyMap<InfoKind, InfoMessage>>(new Map<InfoKind, InfoMessage>());
const restartFailedAtom = atom(false);
/** 从消息中心下载过的更新。下载失败后来源不再报它，照它说明没有下成 */
const attemptedAtom = atom<InfoMessage | null>(null);

const versionOf = (check: HostCheck) => (check.state === 'read' ? check.info.plugin.version : '');

/**
 * 宿主回的 reject 都带 `code`（插件 `src/api/BridgeCore.cpp` 的 `BridgeCore::SendError`）；注入脚本等了
 * 30 s 没有应答、自己放弃的那种不带
 */
function hasErrorCode(reason: unknown): boolean {
  return (
    typeof reason === 'object' && reason !== null && typeof Reflect.get(reason, 'code') === 'string'
  );
}

/**
 * 这一种提醒点过「不再提示」没有：按此刻的插件版本比；版本还没读到时，点过就算，比不出版本的时候
 * 宁可不提示，也不让关掉过的提醒在启动时闪一下
 */
function dismissedNow(dismissed: DismissedReminders, kind: ReminderKind, check: HostCheck) {
  const at = dismissed[kind];
  return at !== undefined && (check.state !== 'read' || at === check.info.plugin.version);
}

/** 此刻的全部消息，按级别、再按种类的固定次序排 */
export const infoMessagesAtom: Atom<readonly InfoMessage[]> = atom((get) => {
  const check = get(checkAtom);
  const found = new Map<InfoKind, Omit<InfoMessage, 'kind' | 'level'>>();
  const add = (kind: InfoKind, params: TranslateParams = {}, detail?: MessageKey) =>
    found.set(kind, detail ? { params, detail } : { params });

  const tooOld =
    check.state === 'read' && !versionAtLeast(check.info.plugin.version, REQUIRED_HOST_VERSION);
  if (tooOld)
    add('hostTooOld', { version: check.info.plugin.version, required: REQUIRED_HOST_VERSION });
  if (check.state === 'unreadable') add('hostVersionUnreadable');
  if (check.state === 'unreachable') add('hostUnreachable');
  const missing = get(missingAtom);
  // 版本过低时缺方法是必然的，处理办法也相同，只报版本
  if (missing.seen && !tooOld)
    add(
      'hostMethodMissing',
      missing.methods.length > 0 ? { methods: missing.methods.join(', ') } : {},
    );

  if (get(get(startupFailureAtom))) add('startupUnconfirmed');
  if (get(get(backendFailureAtom))) add('backendUnavailable');
  const update = get(get(updateNoticeAtom));
  if (update) {
    const { kind, detail, ...params } = update;
    add(kind, params, detail);
    if (kind === 'updateReady' && get(restartFailedAtom))
      found.set(kind, { params, detail: 'info.restartFailed', failed: true });
  }
  const attempted = get(attemptedAtom);
  const reason = get(get(updateFailureAtom));
  if (attempted && reason && !update)
    found.set(attempted.kind, {
      params: { ...attempted.params, reason },
      detail: 'info.updateNotDownloaded',
      failed: true,
    });
  const sources = get(sourcesAtom);
  if (sources.listenHistoryUnsaved && get(sources.listenHistoryUnsaved))
    add('listenHistoryUnsaved');
  for (const { kind, params, detail } of sources.notices ? get(sources.notices) : []) {
    // 主题的更新要先更新组件，说的是同一件事
    if (kind === 'pluginAvailable' && update?.kind === 'updatePlugin') continue;
    add(kind, params, detail);
    if (kind === 'moduleReady' && get(restartFailedAtom))
      found.set(kind, { params: params ?? {}, detail: 'info.restartFailed', failed: true });
  }
  const saving = get(preferenceSaveSummaryAtom);
  if (saving.unavailable) add('preferenceStorageUnavailable');
  if (saving.failed > 0) add('preferencesUnsaved', { count: saving.failed });
  if (saving.retrying) found.set('preferencesUnsaved', { params: {}, busy: true });

  const windowEffects = get(windowEffectsAtom);
  const active: Record<ReminderKind, boolean> = {
    playbackFollowsCursor:
      sources.playbackFollowsCursor !== undefined && get(sources.playbackFollowsCursor) === true,
    playcountMissing: get(sources.playcountMissing),
    atmosComponentMissing: sources.atmosComponentMissing
      ? get(sources.atmosComponentMissing)
      : false,
    libraryNotConfigured: get(sources.libraryNotConfigured),
    // 系统不支持材质时没有可做的事，设置页的窗口背景一项写着原因
    windowEffectsLimited: windowEffects !== null && get(windowEffects.notice) === 'failed',
  };
  const dismissed = get(DISMISSED.atom);
  for (const kind of REMINDER_KINDS)
    if (active[kind] && !dismissedNow(dismissed, kind, check)) add(kind);

  for (const [kind, message] of get(pendingAtom)) {
    // 更新已走到下一步，由新的一条接替
    if (update && update.kind !== kind && message.kind.startsWith('update')) continue;
    found.set(kind, { ...message, ...found.get(kind), busy: true });
  }
  return ORDER.flatMap(({ kind, level }) => {
    const message = found.get(kind);
    return message ? [{ ...message, kind, level }] : [];
  });
});

/** 信息键出不出：有还没看过的消息，或看过了仍要用户处理的；启动等待层收起之前不出 */
export const infoKeyAtom: Atom<boolean> = atom((get) => {
  const seen = get(seenAtom);
  return get(shownAtom) && get(infoMessagesAtom).some(({ kind }) => !seen.has(kind));
});

export const hasBlockingAtom: Atom<boolean> = atom((get) =>
  get(infoMessagesAtom).some((message) => message.level === 'blocking'),
);

/** 横幅上该出的阻断级消息，界面写第一条；空的时候不出横幅，启动等待层收起之前也不出 */
export const infoBannerAtom: Atom<readonly InfoMessage[]> = atom((get) => {
  if (!get(shownAtom)) return [];
  const closed = get(closedAtom);
  return get(infoMessagesAtom).filter(
    (message) => message.level === 'blocking' && !closed.has(message.kind),
  );
});

/**
 * 点过「不再提示」、此刻还算数的提醒有几种；问题眼下在不在都算。插件换了版本的那些已经不算，本来就会
 * 再提示
 */
export const dismissedCountAtom: Atom<number> = atom((get) => {
  const dismissed = get(DISMISSED.atom);
  const check = get(checkAtom);
  return REMINDER_KINDS.filter((kind) => dismissedNow(dismissed, kind, check)).length;
});

/** 诊断信息，界面上的页脚与「复制诊断信息」（`diagnosticText`）用它；读到版本之前为 null */
export const diagnosticsAtom: Atom<Diagnostics | null> = atom((get) => {
  const check = get(checkAtom);
  if (check.state !== 'read') return null;
  const windowEffects = get(windowEffectsAtom);
  return {
    ...diagnosticsOf(check.info),
    ...(windowEffects ? { windowEffects: get(windowEffects.diagnostics) } : {}),
  };
});

export interface InfoCenterService {
  readonly persistence: ConfigPersistence;
  /** 版本核对与「不再提示」的存档读回都做完时兑现，不会拒绝 */
  readonly ready: Promise<void>;
  /** 横幅上此刻的几条本次运行不再出横幅，消息中心里照留。之后新出的阻断级照常出横幅 */
  closeBanner(): void;
  /** 用户看过此刻的消息。看过即可的几种本次运行不再出信息键，要处理的照出 */
  markSeen(): void;
  /**
   * 提醒级「不再提示」：按种类与此刻的插件版本记进 config。版本没读到时记成空串，下次读到了版本
   * 会再提示一次
   */
  dismissReminder(kind: ReminderKind): void;
  /** 忘掉所有「不再提示」与看过的，并清掉 config 里的记录；问题还在的提醒随即重新出现。一条都没记时不写 */
  restoreReminders(): void;
  /** 连不上宿主或读不到版本时再核对一次，成了对应的消息随之消失；其余时候不发 */
  retry(): void;
  /** 只重试调用时失败的偏好，交回原服务使用当前值，已保存的项不重写 */
  retryPreferences(): Promise<void>;
  retryStartup(): void;
  retryBackend(): void;
  /** 主题或模块的新版本已下载时重启 foobar2000，启动时换上；`kind` 是发起的那一条 */
  restartForUpdate(kind: 'updateReady' | 'moduleReady'): void;
  /** 更新多次失败后手动再试一次 */
  retryUpdate(): void;
  /** 更新状态损坏时清掉重来 */
  resetUpdate(): void;
  /** 查到新版但没有自动下载时，由用户下载并安装 */
  installUpdate(): void;
  showChangelog(): void;
  showModules(): void;
  dispose(): void;
}

export function startInfoCenter(
  store: Store,
  reminders: ReminderSources,
  host: InfoCenterFace = fb,
  writer?: Pick<ConfigWriter, 'set'>,
  preferences?: Pick<PagePrefStorage, 'retry'>,
  startup?: StartupConfirmationFeedback,
  update?: UpdateFeedback,
  windowEffects?: WindowEffectsFeedback,
): InfoCenterService {
  store.set(windowEffectsAtom, windowEffects ?? null);
  store.set(startupFailureAtom, startup?.failed ?? atom(false));
  store.set(updateNoticeAtom, update?.notice ?? atom(null));
  store.set(updateFailureAtom, update?.failure ?? atom(null));
  store.set(backendFailureAtom, update?.backend?.failed ?? atom(false));
  store.set(sourcesAtom, reminders);
  store.set(checkAtom, CHECKING);
  store.set(missingAtom, NO_MISSING);
  store.set(closedAtom, new Set<InfoKind>());
  store.set(seenAtom, new Set<InfoKind>());
  store.set(pendingAtom, new Map<InfoKind, InfoMessage>());
  store.set(restartFailedAtom, false);
  store.set(attemptedAtom, null);
  store.set(retryingPreferencesAtom, false);
  store.set(shownAtom, !startup?.shown);
  let disposed = false;
  void startup?.shown?.then(() => {
    if (!disposed) store.set(shownAtom, true);
  });
  // 同步登记：宿主的应答最早也要等 startServices 返回之后才到，装配时排在哪一行都不会漏报
  const offMissing = onMissingMethod((method) => {
    if (disposed) return;
    const { seen, methods } = store.get(missingAtom);
    if (method === null ? seen : methods.includes(method)) return;
    store.set(missingAtom, {
      seen: true,
      methods: method === null ? methods : [...methods, method],
    });
  });
  const prefs = startConfigPrefs(store, [DISMISSED], host, writer);
  const waiter = waitForHost(host);

  // 宿主答了却读不出版本（失败信封，或带错误码的 reject：宿主内部异常、不认这个方法）算读不到版本；
  // 不带错误码的 reject 是宿主那边一直没有应答、调用超时放弃了，才算连不上宿主。reject 照旧经 settle
  // 走一遍，宿主不认的方法照常上报
  async function check(): Promise<void> {
    let answeredWithError = false;
    const answer = await settle(() =>
      host.config.getVersionInfo().catch((reason: unknown) => {
        answeredWithError = hasErrorCode(reason);
        throw reason;
      }),
    );
    if (disposed) return;
    if (answer && answer.success !== false) store.set(checkAtom, { state: 'read', info: answer });
    else if (answer || answeredWithError) store.set(checkAtom, { state: 'unreadable' });
    else store.set(checkAtom, { state: 'unreachable' });
  }

  async function connect(): Promise<void> {
    const arrived = await waiter.done;
    if (disposed) return;
    if (arrived) await check();
    else store.set(checkAtom, { state: 'absent' });
    await prefs.ready;
  }

  /** 发起一次操作。没有结果之前这一条留在原位标成进行中，连点只算一次 */
  async function run(kind: InfoKind, action: () => Promise<unknown>): Promise<void> {
    const message = store.get(infoMessagesAtom).find((item) => item.kind === kind);
    if (disposed || !message || message.busy) return;
    const { level, params } = message;
    store.set(pendingAtom, new Map(store.get(pendingAtom)).set(kind, { kind, level, params }));
    try {
      await action();
    } finally {
      if (!disposed) {
        const rest = new Map(store.get(pendingAtom));
        rest.delete(kind);
        store.set(pendingAtom, rest);
      }
    }
  }

  return {
    ready: connect(),
    persistence: prefs,
    closeBanner() {
      const shown = store.get(infoBannerAtom);
      if (disposed || shown.length === 0) return;
      store.set(closedAtom, new Set([...store.get(closedAtom), ...shown.map(({ kind }) => kind)]));
    },
    markSeen() {
      if (disposed) return;
      const kinds = store.get(infoMessagesAtom).map(({ kind }) => kind);
      const read = kinds.filter((kind) => READ_ONCE.has(kind));
      store.set(seenAtom, new Set([...store.get(seenAtom), ...read]));
    },
    dismissReminder(kind) {
      if (disposed) return;
      const version = versionOf(store.get(checkAtom));
      void prefs.set(DISMISSED, { ...store.get(DISMISSED.atom), [kind]: version });
    },
    restoreReminders() {
      if (disposed) return;
      store.set(seenAtom, new Set<InfoKind>());
      if (Object.keys(store.get(DISMISSED.atom)).length === 0) return;
      void prefs.set(DISMISSED, {});
    },
    retry() {
      const { state } = store.get(checkAtom);
      if (state === 'unreachable') void run('hostUnreachable', check);
      if (state === 'unreadable') void run('hostVersionUnreadable', check);
    },
    async retryPreferences() {
      if (disposed || store.get(retryingPreferencesAtom)) return;
      const config = store.get(configSaveFailuresAtom);
      const local = [...store.get(prefSaveStatesAtom)].filter(
        ([, state]) => state.status === 'failed',
      );
      store.set(retryingPreferencesAtom, true);
      try {
        await Promise.all([
          ...config.map((failure) => failure.retry()),
          ...local.map(([key]) => preferences?.retry(key)),
        ]);
      } finally {
        if (!disposed) store.set(retryingPreferencesAtom, false);
      }
    },
    retryStartup() {
      if (startup) void run('startupUnconfirmed', () => startup.retry());
    },
    retryBackend() {
      const backend = update?.backend;
      if (backend) void run('backendUnavailable', () => backend.retry());
    },
    restartForUpdate(kind) {
      if (!update) return;
      void run(kind, async () => {
        store.set(restartFailedAtom, false);
        const restarting = await update.restart();
        if (!disposed) store.set(restartFailedAtom, !restarting);
      });
    },
    retryUpdate() {
      if (update) void run('updateFailed', () => update.check());
    },
    resetUpdate() {
      if (update) void run('updateStateBroken', () => update.reset());
    },
    installUpdate() {
      if (!update) return;
      void run('updateAvailable', async () => {
        store.set(attemptedAtom, store.get(pendingAtom).get('updateAvailable') ?? null);
        await update.install();
      });
    },
    showChangelog() {
      if (!disposed) update?.showChangelog();
    },
    showModules() {
      if (!disposed) update?.showModules();
    },
    dispose() {
      disposed = true;
      offMissing();
      waiter.cancel();
      prefs.dispose();
    },
  };
}

export const infoCenterKey = serviceKey<InfoCenterService>('infoCenter');
