import { fb } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import { hostCommand, settle } from '../host/hostCall.ts';
import { REQUIRED_HOST_VERSION, versionAtLeast } from '../host/hostInfo.ts';
import { isNightlyPlugin } from '../kit/nightlyVersion.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { BackendConnection } from '../server/backendConnection.ts';
import { readPluginStatus, type PluginTransactionStatus } from '../server/pluginProtocol.ts';
import type { BackendBootstrap, BackendStatus } from './backendBootstrap.ts';
import {
  BUILT_IN_KEYS,
  NIGHTLY_KEYS,
  compareVersions,
  isSha256,
  sha256,
  type PluginCandidate,
  type PublishedKey,
} from './contract.ts';
import { confirmedStartupAtom, type ConfirmedStartup } from './loaderConfirmation.ts';
import { json, marker, record, sameVersion, versionRef } from './loaderContract.ts';
import {
  pluginFits,
  pluginPayload,
  selectPluginCandidate,
  verifyPluginRelease,
  type PluginInstalled,
  type PluginRelease,
} from './pluginRelease.ts';
import { fetchVerified, type ReleaseHttp, type StepProgress } from './releaseFetch.ts';
import { templateFiles, type TemplateFileHost, type TemplateFiles } from './templateFiles.ts';
import { EFFECTIVE_UPDATE_MODE } from './updatePrefs.ts';
import { type UpdaterOptions, type UpdaterService, type UpdatePublication } from './updater.ts';
import { startUpdateRelay } from './updateRelay.ts';
import { loadPointer } from './updateState.ts';

interface PluginOffer {
  readonly candidate: PluginCandidate;
  readonly release: PluginRelease;
  readonly text: string;
  /** 正在用每日构建，这是可以换回的正式版，版本号更低 */
  readonly rollback: boolean;
}
export type PluginUpdateStatus =
  | { readonly phase: 'off' | 'checking' | 'current' }
  | {
      readonly phase: 'available';
      readonly version: string;
      readonly sha256: string;
      /** 两份 DLL 已下载并校验，安装时不必再下载 */
      readonly staged?: true;
      /** 上一次安装没有完成的原因，直到下一次安装开始才清除 */
      readonly failure?: string;
      /** 正在用每日构建，这是可以换回的正式版，版本号更低 */
      readonly rollback?: true;
    }
  | { readonly phase: 'downloading'; readonly version: string; readonly progress?: StepProgress }
  | { readonly phase: 'preparing' | 'restarting'; readonly version: string }
  | { readonly phase: 'blocked'; readonly reason: 'backend' | 'compatibility' }
  /** 等已下载的主题重启生效；`version` 是之后可以更新到的组件，没有更新时省略 */
  | { readonly phase: 'blocked'; readonly reason: 'pending'; readonly version?: string }
  | { readonly phase: 'transaction'; readonly transaction: PluginTransactionStatus }
  | { readonly phase: 'failed'; readonly detail: string; readonly directory?: string };

export interface PluginUpdateHost {
  readonly file: TemplateFileHost & Pick<typeof fb.file, 'delete'>;
  readonly http: ReleaseHttp;
  readonly config: Pick<typeof fb.config, 'getVersionInfo'>;
  readonly misc: Pick<
    typeof fb.misc,
    'getFoobarPath' | 'getComponentPath' | 'getProfilePath' | 'exit'
  >;
  readonly shell: Pick<typeof fb.shell, 'showInExplorer'>;
}
interface PluginUpdaterOptions {
  readonly host?: PluginUpdateHost;
  readonly keys?: readonly PublishedKey[];
  readonly nightlyKeys?: readonly PublishedKey[];
  readonly pause?: () => Promise<void>;
  /** 同 `UpdaterOptions` 的 `leaving`，用于退出 foobar2000 安装组件 */
  readonly leaving?: UpdaterOptions['leaving'];
}
const FAILED_FILE = 'state/failed-plugin-releases.json';
const WRITE_CHUNK = 4 * 1024 * 1024;
const CONNECTING: readonly BackendStatus['phase'][] = [
  'preparing',
  'runtime',
  'installing',
  'connecting',
];

async function failedReleases(files: TemplateFiles): Promise<string[]> {
  const text = await files.readText(FAILED_FILE);
  if (text === null) return [];
  const value = json(text);
  if (
    !record(value) ||
    value.schema !== 1 ||
    !Array.isArray(value.releases) ||
    !value.releases.every(isSha256)
  )
    throw new Error('插件失败记录无法读取');
  return value.releases;
}

/**
 * 插件静默发现与版本匹配；更新模式为自动时再把两份 DLL 提前下载、校验到模板目录的 `state/`。准备事务绑定
 * 本次 foobar2000 进程、还会复制恢复工具，退出宿主并替换文件更是必须先经用户同意，这些都不提前做。
 * 更新要重启几次时，用户只同意一次，后几步由 `relay` 接着做
 */
export function startPluginUpdater(
  store: Store,
  updater: Pick<
    UpdaterService,
    'publication' | 'check' | 'maintain' | 'status' | 'resume' | 'leaveRelay' | 'restart'
  >,
  backend: Pick<BackendBootstrap, 'status'>,
  connection: Pick<BackendConnection, 'request'>,
  options: PluginUpdaterOptions = {},
) {
  const host = options.host ?? fb;
  const keys = options.keys ?? BUILT_IN_KEYS;
  const nightlyKeys = options.nightlyKeys ?? NIGHTLY_KEYS;
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
  const leaving = options.leaving ?? ((quit) => quit());
  const status = atom<PluginUpdateStatus>({ phase: 'off' });
  let disposed = false;
  let generation = 0;
  let offer: PluginOffer | null = null;
  let installing = false;
  /** 已下载并校验过的候选（插件发行清单的哈希）与正在下载的任务；下载失败的候选不在同一轮里重试 */
  let staged: string | null = null;
  let staging: Promise<void> | null = null;
  let stageFailed: string | null = null;
  let refreshing: Promise<void> | null = null;
  let transaction: PluginTransactionStatus | null = null;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let failure: string | null = null;
  let loggedTransaction = '';
  const show = (value: PluginUpdateStatus) => {
    if (!disposed) store.set(status, value);
  };
  const offered = (selected: PluginOffer, ready = false): PluginUpdateStatus => ({
    phase: 'available',
    version: selected.release.version,
    sha256: selected.candidate.sha256,
    ...(ready ? { staged: true as const } : {}),
    ...(failure === null ? {} : { failure }),
    ...(selected.rollback ? { rollback: true as const } : {}),
  });
  function verify(text: string, revokedKeys: readonly string[]): Promise<PluginRelease> {
    const valid = (list: readonly PublishedKey[]) =>
      list.filter((key) => !revokedKeys.includes(key.keyId));
    return verifyPluginRelease(text, valid(keys), valid(nightlyKeys));
  }
  /** 事务失败或取消时记一条日志，并留下原因，让之后的「可更新」状态带上它 */
  function noteTransaction(value: PluginTransactionStatus): void {
    if (value.phase === 'committed') failure = null;
    const cancelled = value.phase === 'cancelled' && value.error;
    if (cancelled) failure = value.error;
    if (!cancelled && value.phase !== 'rolledBack' && value.phase !== 'needsRepair') return;
    if (loggedTransaction === `${value.id}:${value.phase}`) return;
    loggedTransaction = `${value.id}:${value.phase}`;
    (cancelled ? log.warn : log.error)('update', `plugin.${value.phase}`, {
      version: value.version,
      ...(value.error ? { error: value.error } : {}),
    });
  }
  function current(startup: ConfirmedStartup, turn: number): void {
    if (disposed || generation !== turn || store.get(confirmedStartupAtom) !== startup)
      throw new Error('插件更新操作已取消');
    if (store.get(updater.status).phase === 'shared') throw new Error('主题目录被其他实例共用');
  }
  async function installed(startup: ConfirmedStartup): Promise<PluginInstalled> {
    const info = await settle(() => host.config.getVersionInfo());
    if (!info || info.success === false || info.plugin.version !== startup.plugin)
      throw new Error('无法确认当前插件版本');
    return {
      arch: info.is64bit ? 'x64' : 'x86',
      plugin: info.plugin.version,
      theme: startup.session.version.v,
    };
  }
  async function readTransaction(): Promise<PluginTransactionStatus | null> {
    const value = await connection.request('/plugin/status');
    if (value === null) return null;
    const parsed = readPluginStatus(value);
    if (!parsed) throw new Error('插件更新应答无效');
    return parsed;
  }
  async function rememberFailure(
    files: TemplateFiles,
    value: PluginTransactionStatus,
  ): Promise<void> {
    if (value.phase !== 'rolledBack' && value.phase !== 'needsRepair') return;
    const failed = await failedReleases(files);
    if (!failed.includes(value.releaseSha256))
      await files.writeText(
        FAILED_FILE,
        JSON.stringify({ schema: 1, releases: [...failed, value.releaseSha256] }),
        { atomic: true },
      );
  }
  /** 定时轮询更新状态，驱动事务状态机流转与结果刷新 */
  function schedule(delay = 2000): void {
    if (poll !== undefined) clearTimeout(poll);
    if (!disposed)
      poll = setTimeout(() => {
        poll = undefined;
        void refresh();
      }, delay);
  }
  /**
   * 将候选的两份 DLL 下载并校验至 `state/plugin-<发行清单哈希前 16 位>/`，同一发行版本共用同一目录
   * 若目标文件已存在且哈希校验匹配则跳过下载，由提前下载与安装阶段补齐下载共用此段逻辑
   */
  async function ensurePayload(
    selected: PluginOffer,
    files: TemplateFiles,
    check: () => void,
  ): Promise<string> {
    const payload = `state/${pluginPayload(selected.candidate)}`;
    const { version } = selected.release;
    const total = selected.release.files.reduce((sum, file) => sum + file.size, 0);
    let before = 0;
    const report = (received: number) =>
      show({ phase: 'downloading', version, progress: { done: before + received, total } });
    for (const file of selected.release.files) {
      const path = `${payload}/${file.path}`;
      const existing = await files.readBytes(path);
      check();
      if (existing && existing.length === file.size && (await sha256(existing)) === file.sha256) {
        before += file.size;
        continue;
      }
      const fetched = await fetchVerified(
        host.http,
        new URL(file.path, selected.candidate.url).href,
        { ...file, limit: file.size },
        report,
      );
      check();
      if (!fetched.ok) throw new Error(`插件下载失败：${fetched.problem}`);
      for (let offset = 0; offset < fetched.value.length; offset += WRITE_CHUNK) {
        check();
        await files.writeBytes(path, fetched.value.subarray(offset, offset + WRITE_CHUNK), {
          append: offset > 0,
        });
        await pause();
      }
      const actual = await files.readBytes(path);
      if (!actual || (await sha256(actual)) !== file.sha256)
        throw new Error('插件下载文件读回校验失败');
      before += file.size;
      check();
    }
    return payload;
  }
  /** 提前下载候选；失败只记下这个候选，不改状态、不报错，安装时会再下载一次并如实报错 */
  function stage(selected: PluginOffer, startup: ConfirmedStartup): void {
    const sha = selected.candidate.sha256;
    if (staging || installing || staged === sha || stageFailed === sha) return;
    const check = () => {
      if (disposed || installing || store.get(confirmedStartupAtom) !== startup)
        throw new Error('插件提前下载已取消');
      if (store.get(updater.status).phase === 'shared') throw new Error('主题目录被其他实例共用');
    };
    staging = (async () => {
      try {
        show({ phase: 'downloading', version: selected.release.version });
        await ensurePayload(selected, templateFiles(host.file, startup.directory, check), check);
        staged = sha;
        if (offer?.candidate.sha256 === sha) show(offered(selected, true));
      } catch {
        stageFailed = sha;
        if (!disposed && offer?.candidate.sha256 === sha) show(offered(selected));
      }
    })().finally(() => {
      staging = null;
    });
  }
  /** 换回时不提供低于主题要求的组件，换上之后主题起不来 */
  function select(
    publication: UpdatePublication,
    candidates: readonly PluginCandidate[],
    local: PluginInstalled,
    failed: readonly string[],
  ): PluginCandidate | null {
    return selectPluginCandidate(
      candidates.filter(
        (item) =>
          compareVersions(item.version, local.plugin) === 1 ||
          versionAtLeast(item.version, REQUIRED_HOST_VERSION),
      ),
      local,
      failed,
      publication.nightly === null,
    );
  }
  async function findOffer(
    publication: UpdatePublication,
    local: PluginInstalled,
    failed: readonly string[],
    check: () => void,
  ): Promise<PluginOffer | null> {
    const candidates = [...publication.plugins];
    while (candidates.length) {
      const candidate = select(publication, candidates, local, failed);
      if (!candidate) return null;
      candidates.splice(candidates.indexOf(candidate), 1);
      const fetched = await fetchVerified(host.http, candidate.url, {
        ...candidate,
        limit: candidate.size,
      });
      check();
      if (!fetched.ok) throw new Error(`插件发行清单下载失败：${fetched.problem}`);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(fetched.value);
      const release = await verify(text, publication.revokedKeys);
      check();
      if (release.version !== candidate.version || release.arch !== candidate.arch)
        throw new Error('插件发行清单与候选不一致');
      if (pluginFits(release, local))
        return {
          candidate,
          release,
          text,
          rollback: compareVersions(release.version, local.plugin) === -1,
        };
    }
    return null;
  }

  function refresh(): Promise<void> {
    if (disposed || installing) return Promise.resolve();
    if (refreshing) return refreshing;
    const turn = ++generation;
    const startup = store.get(confirmedStartupAtom);
    offer = null;
    refreshing = (async () => {
      if (!startup || store.get(updater.status).phase === 'off') return show({ phase: 'off' });
      const check = () => current(startup, turn);
      const files = templateFiles(host.file, startup.directory, check);
      const service = store.get(backend.status).phase;
      if (service !== 'ready')
        return show(
          service !== 'unsupported' && store.get(updater.publication)?.plugins.length
            ? { phase: 'blocked', reason: 'backend' }
            : { phase: 'off' },
        );
      transaction = await readTransaction();
      check();
      if (transaction) {
        await rememberFailure(files, transaction);
        check();
        noteTransaction(transaction);
        if (!['committed', 'rolledBack', 'cancelled', 'prepared'].includes(transaction.phase)) {
          show({ phase: 'transaction', transaction });
          schedule();
          return;
        }
      }
      const publication = store.get(updater.publication);
      if (!publication?.plugins.length)
        return show(transaction ? { phase: 'transaction', transaction } : { phase: 'off' });
      const pointer = await loadPointer(files);
      const pending =
        pointer.frontend.pending !== undefined ||
        !sameVersion(versionRef(pointer.frontend.version), startup.session.version);
      if (!pending) show({ phase: 'checking' });
      const local = await installed(startup);
      check();
      const failed = await failedReleases(files);
      if (pending) {
        const next = select(publication, publication.plugins, local, failed);
        const newer = next && compareVersions(next.version, local.plugin) === 1;
        return show({
          phase: 'blocked',
          reason: 'pending',
          ...(newer && { version: next.version }),
        });
      }
      offer = await findOffer(publication, local, failed, check);
      check();
      if (publication !== store.get(updater.publication)) return;
      if (offer) {
        show(offered(offer, staged === offer.candidate.sha256));
        if (store.get(EFFECTIVE_UPDATE_MODE) === 'auto') stage(offer, startup);
        return;
      }
      show(
        transaction && ['rolledBack', 'cancelled'].includes(transaction.phase)
          ? { phase: 'transaction', transaction }
          : select(publication, publication.plugins, local, failed)
            ? { phase: 'blocked', reason: 'compatibility' }
            : { phase: 'current' },
      );
    })()
      .catch((error: unknown) => {
        if (!disposed && generation === turn)
          show({
            phase: 'failed',
            detail: error instanceof Error ? error.message : '插件更新检查失败',
          });
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  async function install(expected: string): Promise<void> {
    if (disposed || installing) return;
    const selected = offer;
    if (!selected || selected.candidate.sha256 !== expected)
      return show({ phase: 'failed', detail: '插件候选已变化，请重新检查' });
    installing = true;
    failure = null;
    if (poll !== undefined) clearTimeout(poll);
    const turn = ++generation;
    const startup = store.get(confirmedStartupAtom);
    let prepared: PluginTransactionStatus | null = null;
    try {
      if (!startup) throw new Error('当前主题尚未确认');
      const check = () => current(startup, turn);
      // 提前下载在写同一个目录；`installing` 一置位它就在下一次检查点收手，等它收完再接着写
      await staging;
      show({ phase: 'preparing', version: selected.release.version });
      await updater.check();
      check();
      const publication = store.get(updater.publication);
      if (!publication || !publication.plugins.some((item) => item.sha256 === expected))
        throw new Error('插件候选已变化，请重新检查');
      await updater.maintain(async () => {
        check();
        if (store.get(backend.status).phase !== 'ready') throw new Error('本地后端尚未就绪');
        const files = templateFiles(host.file, startup.directory, check);
        const pointer = await loadPointer(files);
        if (
          pointer.frontend.pending !== undefined ||
          !sameVersion(versionRef(pointer.frontend.version), startup.session.version)
        )
          throw new Error('需要先启动并确认待更新的主题');
        const local = await installed(startup);
        check();
        if (!pluginFits(selected.release, local)) throw new Error('当前插件和主题不在兼容组合内');
        await verify(selected.text, publication.revokedKeys);
        check();
        const installedMarker = marker(
          json(await files.readText(`fe/${startup.session.version.dir}/installed.json`)),
          startup.session.version,
        );
        if (!installedMarker?.releaseSha256) throw new Error('当前主题缺少发行身份');
        const [component, profile, program] = await Promise.all([
          settle(() => host.misc.getComponentPath()),
          settle(() => host.misc.getProfilePath()),
          settle(() => host.misc.getFoobarPath()),
        ]);
        check();
        if (
          !component ||
          component.success === false ||
          !profile ||
          profile.success === false ||
          !program ||
          program.success === false
        )
          throw new Error('无法确认当前宿主的安装目录');
        if (staged !== expected) show({ phase: 'downloading', version: selected.release.version });
        const payload = await ensurePayload(selected, files, check);
        show({ phase: 'preparing', version: selected.release.version });
        const raw = await connection.request('/plugin/prepare', {
          root: isNightlyPlugin(selected.release.version) ? publication.nightly : publication.text,
          request: {
            componentDirectory: component.path,
            profileDirectory: profile.path,
            executable: `${program.path.replace(/[\\/]+$/, '')}\\foobar2000.exe`,
            theme: startup.session.version,
            themeRelease: installedMarker.releaseSha256,
            previousVersion: local.plugin,
            signedRelease: selected.text,
            payloadDirectory: files.path(payload),
          },
        });
        prepared = readPluginStatus(raw);
        if (!prepared || prepared.releaseSha256 !== expected) throw new Error('插件准备应答无效');
        transaction = prepared;
        check();
        const ready = readPluginStatus(await connection.request('/plugin/start', prepared));
        check();
        if (
          !ready ||
          ready.id !== prepared.id ||
          ready.nonce !== prepared.nonce ||
          ready.sha256 !== prepared.sha256 ||
          !ready.attempt ||
          !ready.running ||
          ready.phase !== 'waitingExit'
        )
          throw new Error('执行器尚未确认本次安装');
        const authorization = await connection.request('/plugin/authorize', ready);
        if (!record(authorization) || authorization.success !== true)
          throw new Error('退出授权未获确认');
        check();
        show({ phase: 'restarting', version: selected.release.version });
        if (!(await leaving(() => hostCommand(() => host.misc.exit()))))
          throw new Error('无法退出 foobar2000');
        // 宿主没有按时退出时，复查事务才能读到执行器的结果；正常退出时页面在这之前就已经关了
        schedule(10_000);
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : '插件安装失败';
      failure = detail;
      log.error('update', 'plugin.failed', { detail });
      if (prepared) {
        const ref: PluginTransactionStatus = prepared;
        await connection.request('/plugin/cancel', ref).catch(() => {});
        if (!disposed) schedule();
      }
      if (!disposed)
        show({
          phase: 'failed',
          detail,
          ...(prepared ? { directory: (prepared as PluginTransactionStatus).directory } : {}),
        });
    } finally {
      installing = false;
    }
  }

  /** 找到更新的组件并下载好，答它的发行清单哈希；没有可更新的答 `none`，没查到或没下成答 `failed` */
  async function prepare(): Promise<string> {
    // 刚启动时本地后端还在连接
    await new Promise<void>((resolve) => {
      const look = () => {
        if (CONNECTING.includes(store.get(backend.status).phase)) return;
        off();
        resolve();
      };
      const off = store.sub(backend.status, look);
      offs.push(off);
      look();
    });
    await refreshing;
    await refresh();
    const startup = store.get(confirmedStartupAtom);
    if (!offer || offer.rollback || !startup) {
      const now = store.get(status);
      const settled =
        now.phase === 'transaction'
          ? now.transaction.phase === 'committed'
          : ['off', 'current', 'available'].includes(now.phase);
      return settled ? 'none' : 'failed';
    }
    const sha = offer.candidate.sha256;
    stageFailed = null;
    stage(offer, startup);
    await staging;
    return staged === sha ? sha : 'failed';
  }

  const sync = () => {
    if (refreshing) void refreshing.then(() => refresh());
    else void refresh();
  };
  const offs = [
    store.sub(confirmedStartupAtom, sync),
    store.sub(updater.publication, sync),
    store.sub(backend.status, sync),
    store.sub(EFFECTIVE_UPDATE_MODE, sync),
  ];
  sync();
  const relay = startUpdateRelay(store, updater, { status, stage: prepare, install }, host.file);
  return {
    status: atom((get) => get(status)),
    /** 更新要重启几次时，第一次重启之后的几步 */
    relay,
    async check() {
      await updater.check();
      await refresh();
    },
    install,
    async openRecovery(): Promise<boolean> {
      const own = transaction;
      if (!own) return false;
      return hostCommand(() => host.shell.showInExplorer(`${own.directory}\\recover.cmd`));
    },
    dispose() {
      disposed = true;
      generation += 1;
      relay.dispose();
      for (const off of offs) off();
      if (poll !== undefined) clearTimeout(poll);
    },
  };
}

export const pluginUpdaterKey = serviceKey<ReturnType<typeof startPluginUpdater>>('pluginUpdater');
