import type { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import type { PluginTransactionStatus } from '../server/pluginProtocol.ts';
import { confirmedStartupAtom, type ConfirmedStartup } from './loaderConfirmation.ts';
import type { PluginUpdateStatus } from './pluginUpdater.ts';
import { templateFiles, type TemplateFileHost } from './templateFiles.ts';
import type { RelayRound, UpdaterService } from './updater.ts';
import { clearResume, loadResume, type DoneStep } from './updateState.ts';

/**
 * 更新要重启几次时的后几步。用户确认第一次重启后，每次启动从上次的进度接着做：下载下一步，再自动重启。
 * 主题与组件互相限定版本，两者可能交替更新
 */

export type RelayStage =
  /** 检查、下载并安装主题 */
  | 'theme'
  /** 组件刚换完，等执行器确认新组件；这时关闭 foobar2000 会退回旧组件 */
  | 'confirm'
  /** 下载组件 */
  | 'component'
  /** 准备替换组件，随后退出 foobar2000 */
  | 'install'
  | 'restart';

export type RelayStatus =
  /** reading：启动已确认，正在读上次的进度 */
  | { readonly phase: 'idle' | 'reading' | 'stopped' }
  | {
      readonly phase: 'running';
      readonly stage: RelayStage;
      readonly target: string;
      /** 这次启动先确认过刚换上的组件 */
      readonly confirmed: boolean;
      /** 用户确认之后已换上的版本 */
      readonly done: readonly DoneStep[];
    }
  | { readonly phase: 'done'; readonly version: string };

export interface UpdateRelay {
  readonly status: Atom<RelayStatus>;
  /** 停止自动重启，已下载的内容保留。只在 `leavable` 的阶段有效 */
  leave(): void;
  dispose(): void;
}

interface RelayComponent {
  readonly status: Atom<PluginUpdateStatus>;
  /** 下载合适的组件，答它的发行清单哈希；没有可更新的答 `none`，没下成答 `failed` */
  stage(): Promise<string>;
  install(sha256: string): Promise<void>;
}

/** 一次确认之后最多自动重启的次数 */
const MAX_RESTARTS = 5;
/** 执行器最多等 2 分钟确认新组件，这里多等一会儿 */
const CONFIRM_PAUSE_MS = 2_000;
const CONFIRM_TRIES = 90;
/** 已要求重启而 foobar2000 一直没有退出时，等这么久后停止 */
const RESTART_WAIT_MS = 30_000;

/** 组件事务停在这些阶段时不会再退出 foobar2000 */
const SETTLED: readonly PluginTransactionStatus['phase'][] = [
  'prepared',
  'committed',
  'rolledBack',
  'cancelled',
  'needsRepair',
];

export function leavable(stage: RelayStage): boolean {
  return stage === 'theme' || stage === 'component';
}

/** 安装组件要退出 foobar2000，页面随之关闭；出现其他状态说明没有退出 */
function leaving(status: PluginUpdateStatus): boolean {
  return (
    status.phase === 'restarting' ||
    (status.phase === 'transaction' && !SETTLED.includes(status.transaction.phase))
  );
}

export function startUpdateRelay(
  store: Store,
  updater: Pick<UpdaterService, 'status' | 'resume' | 'leaveRelay' | 'restart'>,
  component: RelayComponent,
  file: TemplateFileHost & Pick<typeof fb.file, 'delete'>,
): UpdateRelay {
  const state = atom<RelayStatus>({ phase: 'idle' });
  const status = atom((get): RelayStatus => {
    const own = get(state);
    return own.phase === 'running' &&
      own.stage === 'theme' &&
      get(updater.status).phase === 'maintenance'
      ? { ...own, stage: 'confirm' }
      : own;
  });
  /** 正在接着做的那次启动；停止、完成或释放后为 null，进行中的步骤随后停下 */
  let active: ConfirmedStartup | null = null;
  let started = false;
  let confirmed = false;
  let round: RelayRound = { restarts: 0, done: [] };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const offs = new Set<() => void>();

  const delay = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        resolve();
      }, ms);
      timers.add(timer);
    });
  /** 组件更新不再处于退出途中时兑现 */
  const stayed = () =>
    new Promise<void>((resolve) => {
      const look = () => {
        if (leaving(store.get(component.status))) return;
        off();
        offs.delete(off);
        resolve();
      };
      const off = store.sub(component.status, look);
      offs.add(off);
      look();
    });
  const step = (stage: RelayStage, target: string) =>
    store.set(state, { phase: 'running', stage, target, confirmed, done: round.done });

  async function end(next: RelayStatus): Promise<void> {
    const startup = active;
    if (!startup) return;
    active = null;
    updater.leaveRelay();
    store.set(state, next);
    await clearResume(templateFiles(file, startup.directory), file);
  }

  async function proceed(startup: ConfirmedStartup): Promise<void> {
    const current = store.get(updater.status);
    const version = startup.session.version.v;
    const settled = current.phase === 'idle' && !current.failure;
    if (settled && !round.component) return end({ phase: 'done', version });
    const themeReady = current.phase === 'ready';
    const needsComponent = settled || (current.phase === 'blocked' && current.limit === 'plugin');
    if ((!themeReady && !needsComponent) || round.restarts >= MAX_RESTARTS)
      return end({ phase: 'stopped' });
    if (themeReady) {
      step('restart', current.latest);
      if (await updater.restart()) await delay(RESTART_WAIT_MS);
      return end({ phase: 'stopped' });
    }
    const target = 'latest' in current ? current.latest : version;
    step('component', target);
    const staged = await component.stage().catch(() => 'failed');
    if (!active) return;
    if (staged === 'none' && settled) return end({ phase: 'done', version });
    if (staged !== 'none' && staged !== 'failed') {
      step('install', target);
      await component.install(staged);
      await stayed();
    }
    return end({ phase: 'stopped' });
  }

  async function run(startup: ConfirmedStartup): Promise<void> {
    active = startup;
    store.set(state, { phase: 'reading' });
    const record = await loadResume(templateFiles(file, startup.directory));
    if (!active) return;
    if (!record) {
      active = null;
      store.set(state, { phase: 'idle' });
      return;
    }
    const theme = startup.session.version.v;
    // 两个版本都没变，上一步没有生效；接着重启只会重复同样的结果
    if (record.theme === theme && record.plugin === startup.plugin)
      return end({ phase: 'stopped' });
    // 新版起不来时，引导页会退回更早的版本
    if (record.last)
      return end(
        theme === record.target ? { phase: 'done', version: theme } : { phase: 'stopped' },
      );
    const plugin = startup.plugin;
    round = {
      restarts: record.restarts,
      done: [
        ...record.done,
        ...(record.theme === theme ? [] : [{ kind: 'theme', version: theme } as const]),
        ...(record.plugin === plugin ? [] : [{ kind: 'plugin', version: plugin } as const]),
      ],
      ...(record.component && { component: true }),
    };
    step('theme', record.target);
    for (let left = CONFIRM_TRIES; left > 0; left -= 1) {
      await updater.resume(round);
      if (!active) return;
      if (store.get(updater.status).phase !== 'maintenance') return proceed(startup);
      if (!confirmed) {
        confirmed = true;
        step('theme', record.target);
      }
      await delay(CONFIRM_PAUSE_MS);
      if (!active) return;
    }
    return end({ phase: 'stopped' });
  }

  const sync = () => {
    const startup = store.get(confirmedStartupAtom);
    if (!startup || started) return;
    started = true;
    void run(startup);
  };
  offs.add(store.sub(confirmedStartupAtom, sync));
  sync();
  return {
    status,
    leave() {
      const now = store.get(status);
      if (now.phase === 'running' && leavable(now.stage)) void end({ phase: 'idle' });
    },
    dispose() {
      active = null;
      for (const timer of timers) clearTimeout(timer);
      for (const off of offs) off();
    },
  };
}
