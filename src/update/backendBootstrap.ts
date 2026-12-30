import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { BackendConnection } from '../server/backendConnection.ts';
import type { RuntimeCheckHost } from '../server/runtimeCheck.ts';
import {
  prepareBackend,
  type BackendInstallProgress,
  type PrepareBackendOptions,
} from './backendInstall.ts';
import { confirmPluginStartup, type PluginConfirmationHost } from './pluginMaintenance.ts';
import { readLocalComponent, type ComponentInstallOptions } from './componentFiles.ts';
import { confirmedStartupAtom, type ConfirmedStartup } from './loaderConfirmation.ts';
import type { VersionRef } from './loaderContract.ts';
import type { PlatformHints, RuntimeInstallHost } from './nodeRuntime.ts';
import { templateFiles, type TemplateFileHost, type TemplateFiles } from './templateFiles.ts';

export type BackendStatus =
  | { readonly phase: 'off' }
  /** 按系统架构判断运行时无法运行，不下载；换系统前不会改变，不提供重试。 */
  | { readonly phase: 'unsupported' }
  | BackendInstallProgress
  | { readonly phase: 'connecting' }
  | { readonly phase: 'ready'; readonly version: string; readonly runtime: string }
  | { readonly phase: 'failed'; readonly reason: 'prepare' | 'stopped'; readonly detail: string };

export interface BackendBootstrapHost
  extends RuntimeInstallHost, RuntimeCheckHost, PluginConfirmationHost {
  readonly file: RuntimeInstallHost['file'] & RuntimeCheckHost['file'] & TemplateFileHost;
}

export interface BackendBootstrapOptions {
  readonly host?: BackendBootstrapHost;
  readonly storageAvailable?: boolean;
  readonly readLocal?: ComponentInstallOptions['readLocal'];
  readonly suffix?: () => string;
  readonly pause?: () => Promise<void>;
  readonly platform?: () => Promise<PlatformHints | null>;
}

export interface BackendBootstrap {
  readonly status: Atom<BackendStatus>;
  retry(): Promise<void>;
  /**
   * 装好另一个已安装前端版本的后端与运行时，不启动也不改状态；重启换到那个版本时不必再下载。
   * 当前版本的后端还在准备时等它结束。装不上时抛错，那个版本启动后会自己补装
   */
  prepareNext(
    files: TemplateFiles,
    version: VersionRef,
    report?: (progress: BackendInstallProgress) => void,
  ): Promise<void>;
  dispose(): void;
}

/** 当前前端自身携带的描述控制补装；没有描述时保持纯前端模式，也不联网。 */
export function startBackendBootstrap(
  store: Store,
  connection: Pick<BackendConnection, 'connect' | 'failed'>,
  options: BackendBootstrapOptions = {},
): BackendBootstrap {
  const host = options.host ?? fb;
  const state = atom<BackendStatus>({ phase: 'off' });
  const lifetime = new AbortController();
  let running: Promise<void> | null = null;
  let attempted: ConfirmedStartup | null = null;
  // 判定中断前的就绪状态：巡检恢复后原样换回
  let interrupted: BackendStatus | null = null;
  const show = (value: BackendStatus) => {
    if (!lifetime.signal.aborted) store.set(state, value);
  };

  function installOptions(
    current: () => void,
    report?: PrepareBackendOptions['report'],
  ): PrepareBackendOptions {
    return {
      current,
      ...(report ? { report } : {}),
      ...(options.platform ? { platform: options.platform } : {}),
      suffix: options.suffix ?? (() => crypto.randomUUID().replaceAll('-', '').slice(0, 6)),
      pause: options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 30))),
      readLocal:
        options.readLocal ??
        ((relative, size) => readLocalComponent(relative, size, lifetime.signal)),
    };
  }

  async function prepare(startup: ConfirmedStartup): Promise<void> {
    const current = () => {
      if (lifetime.signal.aborted || store.get(confirmedStartupAtom) !== startup)
        throw new Error('后端准备已取消');
    };
    const report = (value: BackendStatus) => {
      current();
      show(value);
    };
    const files = templateFiles(host.file, startup.directory, current);
    const version = startup.session.version;
    const backend = await prepareBackend(files, host, version, installOptions(current, report));
    if (typeof backend === 'string') return report({ phase: backend });
    const { runtime } = backend;
    current();
    report({ phase: 'connecting' });
    const connected = await connection.connect({
      directory: files.directory,
      executable: files.path(runtime.executable),
      entry: files.path(backend.entry),
      version: version.v,
      installId: startup.installId,
      sessionId: startup.session.sessionId,
      runtimeVersion: runtime.version,
      runtimeArch: runtime.arch,
    });
    current();
    await confirmPluginStartup(files, startup, connected, host, current);
    report({ phase: 'ready', version: connected.version, runtime: connected.runtime });
  }

  function run(): Promise<void> {
    if (running) return running;
    const startup = store.get(confirmedStartupAtom);
    if (!startup || lifetime.signal.aborted || options.storageAvailable === false)
      return Promise.resolve();
    attempted = startup;
    running = prepare(startup)
      .catch((error: unknown) => {
        if (store.get(confirmedStartupAtom) !== startup) return;
        show({
          phase: 'failed',
          reason: 'prepare',
          detail: error instanceof Error ? error.message : '后端准备失败',
        });
      })
      .finally(() => {
        running = null;
        sync();
      });
    return running;
  }
  const sync = () => {
    const startup = store.get(confirmedStartupAtom);
    if (!startup) show({ phase: 'off' });
    if (startup && startup !== attempted) void run();
  };
  const offs = [
    store.sub(confirmedStartupAtom, sync),
    store.sub(connection.failed, () => {
      const now = store.get(state);
      if (store.get(connection.failed)) {
        if (now.phase !== 'ready') return;
        interrupted = now;
        show({ phase: 'failed', reason: 'stopped', detail: '本地后端连接已中断' });
      } else if (interrupted && now.phase === 'failed' && now.reason === 'stopped') {
        show(interrupted);
      }
    }),
  ];
  sync();
  return {
    status: atom((get) => get(state)),
    retry: run,
    async prepareNext(files, version, report) {
      await running;
      const current = () => {
        if (lifetime.signal.aborted) throw new Error('后端准备已取消');
      };
      current();
      await prepareBackend(files, host, version, installOptions(current, report));
    },
    dispose() {
      lifetime.abort();
      for (const off of offs) off();
    },
  };
}

export const backendBootstrapKey = serviceKey<BackendBootstrap>('backendBootstrap');
