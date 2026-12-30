import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import {
  defineConfigPref,
  oneOf,
  startConfigPrefs,
  type ConfigPersistence,
  type ConfigPrefFace,
} from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import { hostCommand } from '../host/hostCall.ts';
import { isNightlyVersion } from '../kit/nightlyVersion.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { BackendBootstrap } from './backendBootstrap.ts';
import { startChangelogFeed, type Changelog } from './changelogFeed.ts';
import type { ChangelogCatalog } from './changelog.ts';
import {
  BUILT_IN_KEYS,
  NIGHTLY_KEYS,
  NIGHTLY_ROOT_URL,
  ROOT_URL,
  compareVersions,
  readRelease,
  type PublishedKey,
  type RootPayload,
} from './contract.ts';
import { installFrontend } from './frontendInstall.ts';
import { pluginMaintenanceActive } from './pluginMaintenance.ts';
import { confirmedStartupAtom, type ConfirmedStartup } from './loaderConfirmation.ts';
import {
  json,
  marker,
  pendingPointer,
  sameVersion,
  versionRef,
  type LoaderSession,
  type Pointer,
  type VersionRef,
} from './loaderContract.ts';
import { pluginPayload } from './pluginRelease.ts';
import { fetchText, fetchVerified, type ReleaseHttp, type StepProgress } from './releaseFetch.ts';
import { selectRelease, selectRollback, type SelectionLimit } from './releaseSelection.ts';
import { installedThemes, keptStable } from './installedThemes.ts';
import { cleanComponents, cleanVersions, type CleanupHost } from './versionCleanup.ts';
import { INITIAL_TRUST, acceptRoot } from './rootTrust.ts';
import { startRunMarker, type RunMarker, type RunMarkerHost } from './runMarker.ts';
import { templateFiles, type TemplateFileHost, type TemplateFiles } from './templateFiles.ts';
import {
  UpdateStateError,
  initialUpdateState,
  exhaustedFailure,
  loadFailedReleases,
  loadPointer,
  loadUpdateState,
  clearResume,
  saveResume,
  saveUpdateState,
  withFailure,
  withoutFailures,
  type ResumeRecord,
  type UpdateFailure,
  type UpdateState,
} from './updateState.ts';

/**
 * 前端自动更新调度：限定主窗口启动确认后激活
 * 检查、下载、安装与指针写入串行执行且单例排队；新版本写入独立版本目录并原子更新 pending 指针，
 * 不自行重启宿主；从每日构建换回较低的正式版只由用户发起
 */

/** 兼容旧版布尔更新开关；未配置新版模式键时，布尔真回退为 auto，其余回退为 off */
export const AUTO_UPDATE = defineConfigPref('defaultTheme.update.auto', false, (value) =>
  typeof value === 'boolean' ? value : undefined,
);
export const UPDATE_MODES = ['off', 'notify', 'auto'] as const;
/** 更新策略模式：off 仅手动触发，notify 定时检查仅提示，auto 定时检查并就绪下载；均不执行自动重启 */
export type UpdateMode = (typeof UPDATE_MODES)[number];
/** 未显式持久化时为 null，根据旧版配置推算回退值 */
export const UPDATE_MODE = defineConfigPref<UpdateMode | null>(
  'defaultTheme.update.mode',
  null,
  oneOf(UPDATE_MODES),
);
/** 生效的更新模式：显式配置优先，没有时由旧版布尔开关推算 */
export const EFFECTIVE_UPDATE_MODE = atom<UpdateMode>(
  (get) => get(UPDATE_MODE.atom) ?? (get(AUTO_UPDATE.atom) ? 'auto' : 'off'),
);
export const UPDATE_CHANNELS = ['stable', 'nightly'] as const;
/** 更新渠道：nightly 在正式版之外另收每日构建 */
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];
export const UPDATE_CHANNEL = defineConfigPref<UpdateChannel>(
  'defaultTheme.update.channel',
  'stable',
  oneOf(UPDATE_CHANNELS),
);
/** 触发检查的动作语义：包含定时轮询、手动检查、即时安装、状态重置恢复，以及重启后接着做没完成的更新 */
type CheckKind = 'scheduled' | 'manual' | 'install' | 'reset' | 'resume';

export type UpdateStatus =
  | { readonly phase: 'maintenance' }
  /** 更新器休眠阶段：未完成启动确认、确认异常或运行于非支持环境 */
  | { readonly phase: 'off'; readonly reason?: 'storage' }
  | {
      readonly phase: 'idle';
      /** 最近一次拉取根清单的时间戳（毫秒），包含成功与网络错误 */
      readonly checkedAt: number | null;
      readonly failure: UpdateFailure | null;
      /** 同一版本遭遇连续相同错误达到上限时，定时检查阻断重试，仅允许手动操作触发 */
      readonly gaveUp: boolean;
      /** 失败的是每日构建的清单；正式版已检查过，没有更新 */
      readonly nightly?: true;
    }
  | { readonly phase: 'checking' }
  | {
      readonly phase: 'downloading' | 'installing';
      readonly version: string;
      readonly progress?: StepProgress;
      /** 主题文件已装好，正在为它准备本地后端与运行时 */
      readonly backend?: true;
    }
  | {
      readonly phase: 'ready';
      readonly version: string;
      readonly notes: Readonly<Record<string, string>>;
      readonly latest: string;
      readonly limit: SelectionLimit | null;
      readonly pluginRange: string | null;
    }
  /** 发现可用版本但未自动下载：适用于仅通知或手动模式，等待用户主动确认安装 */
  | {
      readonly phase: 'available';
      readonly version: string;
      readonly latest: string;
      readonly limit: SelectionLimit | null;
      readonly pluginRange: string | null;
      /** 正在用每日构建，这是可以换回的正式版，版本号更低 */
      readonly rollback?: true;
    }
  | {
      readonly phase: 'blocked';
      readonly latest: string;
      readonly limit: SelectionLimit;
      readonly pluginRange: string | null;
    }
  /** 仅状态损坏时允许就地重置；其余限制须由用户手动修复且保留故障版本记录 */
  | {
      readonly phase: 'manual';
      readonly reason: 'format' | 'updater' | 'trust' | UpdateStateError['reason'];
    }
  /** 检测到多实例共用模板目录：挂起检查与版本清理直至下次启动 */
  | { readonly phase: 'shared' }
  /** 运行期间主题文件被外部覆盖，指针版本与本次启动的版本不一致：停止写入指针并等待重启生效 */
  | { readonly phase: 'replaced' };

export interface UpdaterHost extends ConfigPrefFace {
  readonly http: ReleaseHttp;
  readonly file: TemplateFileHost & RunMarkerHost['file'] & CleanupHost['file'];
  readonly misc: Pick<typeof fb.misc, 'restart'>;
  readonly on: typeof fb.on;
}
export interface UpdaterOptions {
  readonly host?: UpdaterHost;
  readonly writer?: Pick<ConfigWriter, 'set'>;
  readonly storageAvailable?: boolean;
  readonly keys?: readonly PublishedKey[];
  readonly nightlyKeys?: readonly PublishedKey[];
  readonly random?: () => number;
  readonly now?: () => number;
  readonly suffix?: () => string;
  readonly pause?: () => Promise<void>;
  /** 重启 foobar2000 经它执行，由装配层在重启前保存页面，答 `quit` 的结果 */
  readonly leaving?: (quit: () => Promise<boolean>) => Promise<boolean>;
  /** 本地后端的安装：新版本装好后，重启前经它备好同版本的后端；连上之后才清理旧的后端与运行时 */
  readonly backend?: Pick<BackendBootstrap, 'status' | 'prepareNext'>;
}
export interface UpdaterService {
  readonly status: Atom<UpdateStatus>;
  readonly mode: Atom<UpdateMode>;
  readonly channel: Atom<UpdateChannel>;
  /** 本地内置副本或远端聚合变更日志；均不可用时为 null */
  readonly changelog: Atom<Changelog | null>;
  readonly changelogLoading: Atom<boolean>;
  readonly changelogFailed: Atom<boolean>;
  readonly catalog: Atom<ChangelogCatalog | null>;
  readonly persistence: ConfigPersistence;
  readonly publication: Atom<UpdatePublication | null>;
  /** 要重启几次的更新等用户确认时不为 null */
  readonly consent: Atom<RestartConsent | null>;
  /**
   * 执行组件维护事务，与主题检查、指针写入及版本清理共享串行队列；
   * 执行中标记为 maintenance 阶段且禁止重启；未确认启动、存储不可用或存在冲突事务时拒绝受理
   */
  maintain(action: () => Promise<void>): Promise<void>;
  setMode(mode: UpdateMode): Promise<boolean>;
  /** 换渠道后随即检查一次；检查结束时兑现，已保存答 true */
  setChannel(channel: UpdateChannel): Promise<boolean>;
  /** 用户手动检查：忽略失败次数上限，自动模式继续下载安装，并发检查复用同一次拉取 */
  check(): Promise<void>;
  /** 用户确认下载安装：排队等待当前任务完成后检查，发现可用版本即刻开始下载安装 */
  install(): Promise<void>;
  /** 恢复损坏的更新状态：重置本地状态记录并立即发起一次前台检查 */
  reset(): Promise<void>;
  /**
   * 重启 foobar2000，未能重启时答 false。更新还差几步时先经 `consent` 征得同意，再记下进度供下次启动
   * 接着做；用户取消答 true
   */
  restart(): Promise<boolean>;
  /**
   * 接着做上次重启前没完成的更新：不论更新方式都下载下一步。此后到 `leaveRelay` 为止，`restart` 不再
   * 征求同意。`round` 是到这次启动为止的进度
   */
  resume(round: RelayRound): Promise<void>;
  leaveRelay(): void;
  dispose(): void;
}

/** 用户确认之后已自动重启的次数与已换上的版本 */
export type RelayRound = Pick<ResumeRecord, 'restarts' | 'done'>;

export interface RestartConsent {
  /** 要更新到的版本 */
  readonly latest: string;
  answer(agreed: boolean): void;
}

export interface UpdatePublication {
  readonly text: string;
  readonly payload: RootPayload;
  readonly revokedKeys: readonly string[];
  /** 每日构建的清单原文；渠道是正式版时为 null，这次没取到时省略 */
  readonly nightly?: string | null;
}

const FIRST_CHECK_MS = 60_000;
const INTERVAL_MS = 6 * 60 * 60_000;
/** 定时轮询周期叠加正负 10% 随机抖动，平抑并发请求洪峰 */
const JITTER = 0.1;
const ROOT_LIMIT = 2 * 1024 * 1024;
const RELEASE_LIMIT = 1024 * 1024;
const WRITE_PAUSE_MS = 30;
/** 历史版本清理延迟至启动 10 分钟后执行，确保多实例探测与初始运行状态已稳定 */
const CLEANUP_DELAY_MS = 10 * 60_000;

/** 校验主题是否被外部覆盖安装；启动确认后当前运行版本应与指针指向一致 */
function replaced(pointer: Pointer, session: LoaderSession): boolean {
  return !sameVersion(versionRef(pointer.frontend.version), session.version);
}

/** 按原渠道下载、换渠道后不该再启用的版本 */
function offChannel(pending: string, current: string, channel: UpdateChannel): boolean {
  return channel === 'stable'
    ? isNightlyVersion(pending)
    : (compareVersions(pending, current) ?? 0) < 0;
}

/** 装完这一步还要再重启才到得了最新版；`manual` 是本更新器装不了的，接着做也到不了 */
export function unfinished(
  status: UpdateStatus,
): status is Extract<UpdateStatus, { readonly latest: string }> {
  return 'limit' in status && status.limit !== null && status.limit !== 'manual';
}

function randomSuffix(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => alphabet[byte % 36]).join(
    '',
  );
}

export function startUpdater(store: Store, options: UpdaterOptions = {}): UpdaterService {
  const host = options.host ?? fb;
  const keys = options.keys ?? BUILT_IN_KEYS;
  const nightlyKeys = options.nightlyKeys ?? NIGHTLY_KEYS;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const leaving = options.leaving ?? ((quit) => quit());
  const install = {
    suffix: options.suffix ?? randomSuffix,
    pause:
      options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, WRITE_PAUSE_MS))),
  };
  const prefs = startConfigPrefs(
    store,
    [UPDATE_MODE, AUTO_UPDATE, UPDATE_CHANNEL],
    host,
    options.writer,
  );
  const feed = startChangelogFeed(store);
  const status = atom<UpdateStatus>({ phase: 'off' });
  const catalog = atom<ChangelogCatalog | null>(null);
  const publication = atom<UpdatePublication | null>(null);
  const consent = atom<RestartConsent | null>(null);
  let disposed = false;
  let running: Promise<void> | undefined;
  /** 串行化检查、安装与清理任务，避免计算历史保留集时并发执行新版本解压 */
  let queue: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  let presence: RunMarker | undefined;
  let checkedAt: number | null = null;
  let maintaining = false;
  /** 接着做没完成的更新时的进度；其余时候为 null */
  let relayed: RelayRound | null = null;
  /** 后端已备好的前端目录，同一次运行里不重复校验 */
  let backendReady: string | null = null;

  function alive(): void {
    if (disposed) throw new Error('更新服务已释放');
    if (presence?.shared()) throw new Error('主题目录被其他实例共用');
  }
  function show(next: UpdateStatus): void {
    if (!disposed) store.set(status, next);
  }
  function idle(failure: UpdateFailure | null, gaveUp = false, nightly = false): void {
    show(
      presence?.shared()
        ? { phase: 'shared' }
        : { phase: 'idle', checkedAt, failure, gaveUp, ...(nightly && { nightly }) },
    );
  }
  /** 记录版本故障计数；持久化失败不阻断状态展示，后续周期继续重试 */
  async function fail(
    files: TemplateFiles,
    state: UpdateState,
    version: string,
    failure: UpdateFailure,
  ): Promise<void> {
    const next = withFailure(state, version, failure);
    if (next !== state)
      try {
        await saveUpdateState(files, next);
      } catch {
        alive();
      }
    idle(failure);
  }

  async function dropPending(files: TemplateFiles): Promise<void> {
    const pointer = pendingPointer(await loadPointer(files), null);
    await files.writeText('current.json', JSON.stringify(pointer), { atomic: true });
  }

  /** 下次启动换上 `version`；主题文件已被别处换过、或有组件事务时不写，答 false */
  async function stage(
    files: TemplateFiles,
    startup: ConfirmedStartup,
    version: VersionRef,
  ): Promise<boolean> {
    const latest = await loadPointer(files);
    if (replaced(latest, startup.session)) {
      show({ phase: 'replaced' });
      return false;
    }
    const pointer = pendingPointer(latest, version);
    if (await pluginMaintenanceActive(files)) {
      show({ phase: 'maintenance' });
      return false;
    }
    await files.writeText('current.json', JSON.stringify(pointer), { atomic: true });
    alive();
    return true;
  }

  /** 读取并接受每日构建的清单，状态先落盘；失败时答原因，不影响正式版的更新 */
  async function readNightly(
    files: TemplateFiles,
    state: UpdateState,
  ): Promise<
    | { readonly state: UpdateState; readonly payload: RootPayload; readonly text: string }
    | UpdateFailure
  > {
    const known = state.nightly ?? INITIAL_TRUST;
    // 每日构建的钥在正式版的清单里吊销
    const revokedKeys = [...new Set([...known.revokedKeys, ...state.trust.revokedKeys])];
    const root = await fetchText(host.http, NIGHTLY_ROOT_URL, ROOT_LIMIT);
    alive();
    if (!root.ok) return root.problem;
    const decision = await acceptRoot({ ...known, revokedKeys }, root.value, nightlyKeys);
    alive();
    if (decision.kind === 'manual') return 'invalid';
    if (decision.kind !== 'accepted') return decision.kind;
    const next = { ...state, nightly: decision.state };
    await saveUpdateState(files, next);
    return { state: next, payload: decision.payload, text: root.value };
  }

  /** 重启前备好新版本的后端与运行时。备不好不算更新失败，新版本启动后会自己补装 */
  async function prepareBackend(files: TemplateFiles, version: VersionRef): Promise<void> {
    if (!options.backend || backendReady === version.dir) return;
    const preparing = { phase: 'installing', version: version.v, backend: true } as const;
    show(preparing);
    try {
      await options.backend.prepareNext(files, version, (value) =>
        show(
          value.phase === 'runtime'
            ? { ...preparing, progress: { done: value.completed, total: value.total } }
            : preparing,
        ),
      );
      backendReady = version.dir;
    } catch (error) {
      log.warn('update', 'backend.prepareFailed', {
        detail: error instanceof Error ? error.message : String(error),
      });
    }
    alive();
  }

  async function run(startup: ConfirmedStartup, kind: CheckKind): Promise<void> {
    const manual = kind !== 'scheduled' && kind !== 'resume';
    const current = startup.session.version.v;
    // 渠道读回之前是缺省的正式版，按它检查会去掉已下载的每日构建
    await prefs.ready;
    const channel = store.get(UPDATE_CHANNEL.atom);
    if (presence?.shared()) return show({ phase: 'shared' });
    const files = templateFiles(host.file, startup.directory, alive);
    store.set(catalog, null);
    if (await pluginMaintenanceActive(files)) {
      show({ phase: 'maintenance' });
      return;
    }
    const installed = await loadPointer(files);
    if (replaced(installed, startup.session)) return show({ phase: 'replaced' });
    show({ phase: 'checking' });
    // 先于联网：离线时换渠道，下次启动也不启用原渠道的版本
    const left = versionRef(installed.frontend.pending);
    if (left && offChannel(left.v, current, channel)) await dropPending(files);
    store.set(publication, null);
    if (kind === 'reset') {
      await loadFailedReleases(files);
      await loadPointer(files);
      await saveUpdateState(files, initialUpdateState());
    }
    let state = await loadUpdateState(files);
    const root = await fetchText(host.http, ROOT_URL, ROOT_LIMIT);
    checkedAt = now();
    if (!root.ok) {
      // 断网时用本机留着的正式版换回
      const kept =
        kind === 'install' && channel === 'stable'
          ? await keptStable(files, host, startup.session.version, state.trust.revoked)
          : null;
      if (!kept) return idle(root.problem);
      if (!(await stage(files, startup, kept))) return;
      await prepareBackend(files, kept);
      const { v } = kept;
      return show({
        phase: 'ready',
        version: v,
        notes: {},
        latest: v,
        limit: null,
        pluginRange: null,
      });
    }
    const decision = await acceptRoot(state.trust, root.value, keys);
    alive();
    if (decision.kind === 'manual') return show({ phase: 'manual', reason: decision.reason });
    if (decision.kind !== 'accepted') return idle(decision.kind);
    state = { ...state, trust: decision.state };
    // 根清单先原子落盘更新信任集与撤回表，随后按已校验清单执行版本筛选与下载
    await saveUpdateState(files, state);
    const { payload } = decision;
    const published = { text: root.value, payload, revokedKeys: decision.state.revokedKeys };
    let nightly: RootPayload | null = null;
    let nightlyText: string | null = null;
    let nightlyFailure: UpdateFailure | null = null;
    if (channel === 'nightly') {
      const answer = await readNightly(files, state);
      if (typeof answer === 'string') nightlyFailure = answer;
      else ({ state, payload: nightly, text: nightlyText } = answer);
    }
    // 两份清单一起公布：先公布正式版的那份，后端会以为渠道已换回正式版
    store.set(publication, nightlyFailure ? published : { ...published, nightly: nightlyText });
    const changelog = nightly?.changelog ?? payload.changelog;
    // 变更日志后置拉取，避免非关键网络请求阻塞检查流程
    queue = queue.then(() => feed.refresh(host.http, changelog));

    // 每日构建的钥只管每日构建：清单里别的版本号一律不认
    const candidates = [
      ...payload.stable,
      ...(nightly?.stable ?? []).filter((item) => isNightlyVersion(item.version)),
    ];
    const revoked = [
      ...payload.revoked,
      ...(state.nightly?.revoked ?? []).filter(isNightlyVersion),
    ];
    let pending = versionRef((await loadPointer(files)).frontend.pending);
    if (pending && revoked.includes(pending.v)) {
      await dropPending(files);
      pending = null;
    }
    const context = {
      current,
      plugin: startup.plugin,
      loader: startup.session.loader,
      revoked,
      failed: await loadFailedReleases(files),
    };
    let choice = selectRelease(candidates, context);
    // 更高的正式版要先更新组件时也换回：每日构建的组件不一定能单独更新，换回后按正式版的路走
    const rollback =
      channel === 'stable' && isNightlyVersion(current) && choice.kind !== 'install'
        ? selectRollback(candidates, context)
        : null;
    alive();
    store.set(catalog, {
      candidates,
      context,
      pending: pending?.v ?? null,
      target: choice.kind === 'install' ? choice.candidate.version : null,
    });
    if (rollback)
      choice = {
        kind: 'install',
        candidate: rollback,
        latest: rollback.version,
        limit: null,
        pluginRange: null,
      };
    if (choice.kind === 'current') return idle(nightlyFailure, false, nightlyFailure !== null);
    if (choice.kind === 'blocked')
      return show({
        phase: 'blocked',
        latest: choice.latest,
        limit: choice.limit,
        pluginRange: choice.pluginRange,
      });
    const { candidate } = choice;
    const downloaded =
      pending?.v === candidate.version &&
      marker(json(await files.readText(`fe/${pending.dir}/installed.json`)), pending)
        ?.releaseSha256 === candidate.releaseSha256;
    const download =
      kind === 'install' ||
      (!rollback && (kind === 'resume' || store.get(EFFECTIVE_UPDATE_MODE) === 'auto'));
    if (!download && !downloaded)
      return show({
        phase: 'available',
        version: candidate.version,
        latest: choice.latest,
        limit: choice.limit,
        pluginRange: choice.pluginRange,
        ...(rollback && { rollback: true }),
      });
    const exhausted = exhaustedFailure(state, candidate.version);
    if (exhausted && !manual) return idle(exhausted, true);

    show({ phase: 'downloading', version: candidate.version });
    const releaseBytes = await fetchVerified(host.http, candidate.release, {
      sha256: candidate.releaseSha256,
      limit: RELEASE_LIMIT,
    });
    alive();
    if (!releaseBytes.ok) return fail(files, state, candidate.version, releaseBytes.problem);
    const release = readRelease(new TextDecoder().decode(releaseBytes.value), candidate);
    if (!release) return fail(files, state, candidate.version, 'release');
    const ready = {
      phase: 'ready',
      version: candidate.version,
      notes: release.notes,
      latest: choice.latest,
      limit: choice.limit,
      pluginRange: choice.pluginRange,
    } as const;
    if (pending && downloaded) {
      await prepareBackend(files, pending);
      return show(ready);
    }

    // 换渠道时本机往往留着这一份，不再下载
    const local = (await installedThemes(files, host)).find(
      (item) => item.ref.v === candidate.version && item.releaseSha256 === candidate.releaseSha256,
    );
    let version = local?.ref;
    if (!version) {
      const { url, sha256, size } = release.frontend;
      const zip = await fetchVerified(host.http, url, { sha256, size, limit: size }, (done) =>
        show({
          phase: 'downloading',
          version: candidate.version,
          progress: { done, total: size },
        }),
      );
      alive();
      if (!zip.ok) return fail(files, state, candidate.version, zip.problem);
      show({ phase: 'installing', version: candidate.version });
      const result = await installFrontend(
        files,
        candidate.version,
        candidate.releaseSha256,
        zip.value,
        {
          ...install,
          progress: (done, total) =>
            show({ phase: 'installing', version: candidate.version, progress: { done, total } }),
        },
      );
      alive();
      if (!result.ok) return fail(files, state, candidate.version, result.problem);
      version = result.version;
    }
    // 外部写入可能在解压期间改写指针，写入 pending 前重新校验指针与当前运行版本的一致性
    if (!(await stage(files, startup, version))) return;
    store.set(catalog, (value) => value && { ...value, pending: candidate.version });
    if (state.failures[candidate.version])
      await saveUpdateState(files, withoutFailures(state, candidate.version));
    // 先写指针再备后端：下载运行时期间退出，下次启动照样换到新版本
    await prepareBackend(files, version);
    show(ready);
  }

  function check(kind: CheckKind): Promise<void> {
    if (running) return running;
    const startup = store.get(confirmedStartupAtom);
    if (
      disposed ||
      options.storageAvailable === false ||
      !startup ||
      (kind === 'scheduled' && store.get(EFFECTIVE_UPDATE_MODE) === 'off')
    )
      return Promise.resolve();
    const task = queue.then(() =>
      run(startup, kind).catch((error: unknown) => {
        if (disposed) return;
        if (presence?.shared()) show({ phase: 'shared' });
        else if (error instanceof UpdateStateError) show({ phase: 'manual', reason: error.reason });
        else idle('storage');
      }),
    );
    queue = task;
    running = task.finally(() => {
      running = undefined;
    });
    return running;
  }

  /** 记不下来只是下次启动不会接着做，不影响这次重启 */
  async function remember(startup: ConfirmedStartup, target: string, last: boolean): Promise<void> {
    await saveResume(templateFiles(host.file, startup.directory, alive), {
      theme: startup.session.version.v,
      plugin: startup.plugin,
      target,
      restarts: relayed ? relayed.restarts + 1 : 0,
      done: relayed?.done ?? [],
      last,
    }).catch(() => {});
  }
  function agreed(latest: string): Promise<boolean> {
    store.get(consent)?.answer(false);
    return new Promise((resolve) => {
      store.set(consent, {
        latest,
        answer(value) {
          store.set(consent, null);
          resolve(value);
        },
      });
    });
  }

  /** 最近一次接受的根清单里，比正在用的组件更新的各版安装包目录名；没有检查过时为空，要装时重新下载 */
  function neededPlugins(plugin: string): string[] {
    return (store.get(publication)?.payload.plugins ?? [])
      .filter((item) => compareVersions(item.version, plugin) === 1)
      .map(pluginPayload);
  }

  function clean(startup: ConfirmedStartup): void {
    queue = queue.then(async () => {
      if (disposed || !presence || presence.shared()) return;
      const files = templateFiles(host.file, startup.directory, alive);
      try {
        if (await pluginMaintenanceActive(files)) return;
        const { version } = startup.session;
        await cleanVersions(files, host, version, await presence.stale(), alive);
        if (options.backend && store.get(options.backend.status).phase === 'ready')
          await cleanComponents(files, host, version, neededPlugins(startup.plugin), alive);
      } catch {
        // 清理异常不阻断本次运行，未能删除的历史目录留待下次启动清理
      }
    });
  }

  /** 宿主挂起恢复后自动补发已超期的定时检查，无需额外注入补偿事件 */
  function plan(delay: number): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void check('scheduled').finally(() => {
        if (!disposed && !presence?.shared() && store.get(EFFECTIVE_UPDATE_MODE) !== 'off')
          plan(INTERVAL_MS * (1 - JITTER + 2 * JITTER * random()));
      });
    }, delay);
  }

  function sync(): void {
    if (disposed) return;
    if (options.storageAvailable === false) return show({ phase: 'off', reason: 'storage' });
    const startup = store.get(confirmedStartupAtom);
    if (startup && !presence) {
      const files = templateFiles(host.file, startup.directory, alive);
      presence = startRunMarker(files, host, startup.session.sessionId, () => {
        show({ phase: 'shared' });
        if (timer !== undefined) clearTimeout(timer);
        if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
        timer = undefined;
        cleanupTimer = undefined;
      });
      void presence.refresh();
      const dir = startup.session.version.dir;
      queue = queue.then(() => feed.loadBundled(files, dir));
      cleanupTimer = setTimeout(() => clean(startup), CLEANUP_DELAY_MS);
    }
    if (startup && store.get(status).phase === 'off') idle(null);
    if (startup && !presence?.shared() && store.get(EFFECTIVE_UPDATE_MODE) !== 'off') {
      // 即使当前检查正在执行仍排入队列，避免前台手动检查结束后丢失自动轮询调度
      if (timer === undefined) plan(FIRST_CHECK_MS);
    } else if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }
  const offs = [store.sub(confirmedStartupAtom, sync), store.sub(EFFECTIVE_UPDATE_MODE, sync)];
  sync();

  return {
    status: atom((get) => get(status)),
    mode: EFFECTIVE_UPDATE_MODE,
    channel: UPDATE_CHANNEL.atom,
    changelog: feed.changelog,
    changelogLoading: feed.loading,
    changelogFailed: feed.failed,
    catalog: atom((get) => get(catalog)),
    persistence: prefs,
    publication: atom((get) => get(publication)),
    consent: atom((get) => get(consent)),
    maintain(action) {
      const startup = store.get(confirmedStartupAtom);
      const task = queue.then(async () => {
        alive();
        if (
          !startup ||
          options.storageAvailable === false ||
          store.get(confirmedStartupAtom) !== startup
        )
          throw new Error('当前安装尚未就绪');
        const files = templateFiles(host.file, startup.directory, alive);
        if (await pluginMaintenanceActive(files)) throw new Error('已有插件维护事务');
        const previous = store.get(status);
        maintaining = true;
        show({ phase: 'maintenance' });
        try {
          if (unfinished(previous)) await remember(startup, previous.latest, false);
          await action();
        } catch (error) {
          await clearResume(files, host.file);
          throw error;
        } finally {
          maintaining = false;
          if (!disposed && !(await pluginMaintenanceActive(files))) show(previous);
        }
      });
      queue = task.catch(() => {});
      return task;
    },
    setMode: (value) =>
      options.storageAvailable === false ? Promise.resolve(false) : prefs.set(UPDATE_MODE, value),
    async setChannel(value) {
      if (options.storageAvailable === false) return false;
      const saved = prefs.set(UPDATE_CHANNEL, value);
      // 正在进行的检查用的是原来的渠道
      await running;
      // 选了渠道就备好那边的版本，重启一次即可换过去
      await check('install');
      return saved;
    },
    check: () => check('manual'),
    install: () => (running ?? Promise.resolve()).then(() => check('install')),
    reset: () =>
      (running ?? Promise.resolve()).then(() => {
        const current = store.get(status);
        if (current.phase === 'manual' && current.reason === 'state') return check('reset');
      }),
    async restart() {
      const current = store.get(status);
      if (maintaining || current.phase === 'maintenance') return false;
      const startup = store.get(confirmedStartupAtom);
      if (startup && current.phase === 'ready') {
        const more = unfinished(current);
        if (more && relayed === null && !(await agreed(current.latest))) return true;
        if (more || relayed !== null) await remember(startup, current.latest, !more);
      }
      return leaving(() => hostCommand(() => host.misc.restart()));
    },
    resume(round) {
      relayed = round;
      return check('resume');
    },
    leaveRelay() {
      relayed = null;
    },
    dispose() {
      disposed = true;
      for (const off of offs) off();
      if (timer !== undefined) clearTimeout(timer);
      if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
      presence?.dispose();
      feed.dispose();
      prefs.dispose();
    },
  };
}

export const updaterKey = serviceKey<UpdaterService>('updater');
