import { readdir, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord, type MusicPlatform } from '../../src/server/musicObjects.ts';
import type {
  MusicUninstallRequest,
  MusicUninstallResult,
  MusicUninstallStep,
} from '../../src/server/musicUninstall.ts';
import type { ComponentInstall } from './componentInstall.ts';
import type { LoadedSource } from './sourcePackages.ts';
import type { TrackStore } from './trackStore.ts';

const REMOVE = { recursive: true, force: true, maxRetries: 3 } as const;

export interface ComponentUninstallDeps {
  readonly store: Pick<TrackStore, 'remove'>;
  readonly favorites: { removePlatforms(platforms: readonly MusicPlatform[]): Promise<number> };
  /** 卸载时作废的流地址缓存 */
  readonly caches: readonly { clear(): void }[];
  /** 经下载安装的来源包 */
  readonly packages: {
    /** 各包状态目录的上级 */
    readonly states: string;
    /** 没有这个名字的安装器时为 null：开发时直接加载的包不能卸载 */
    installer(name: string): Pick<ComponentInstall, 'state' | 'remove'> | null;
    /** 这个包现在提供的平台，别的包压过的不算 */
    platforms(name: string): MusicPlatform[];
    /** 从分派里拿掉这个包并交出；没有加载时为 null */
    detach(name: string): LoadedSource | null;
    /** 删掉换成来源包之前留下的旧状态，`sources` 同卸载请求 */
    forget?(name: string, sources: boolean): Promise<void>;
  };
}

/** 删掉 `root` 下的全部内容，只留 `keep` 与它的上级目录 */
export async function removeExcept(root: string, keep: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return;
    throw error;
  }
  for (const name of names) {
    const path = join(root, name);
    if (path === keep) continue;
    if (keep.startsWith(path + sep)) await removeExcept(path, keep);
    else await rm(path, REMOVE);
  }
}

/**
 * 卸载经下载安装的来源包。卸载与其他请求互斥：开始时撤销在途的请求并等它们结束，
 * 卸载期间到达的请求等卸载做完再开始，免得在途的写入把刚删的文件或缓存行写回来
 */
export function startComponentUninstall(deps: ComponentUninstallDeps) {
  let cancel = new AbortController();
  const active = new Set<Promise<unknown>>();
  let held: Promise<unknown> | null = null;

  /**
   * 包的状态目录里声明保留的部分（导入的音源）只在勾了 `sources` 时删。
   * 包没加载起来时不知道哪些该保留，状态目录整个留着，勾了 `sources` 才删
   */
  async function steps(input: MusicUninstallRequest): Promise<MusicUninstallResult> {
    const name = input.component;
    const installer = deps.packages.installer(name);
    if (!installer) throw new MusicError('unsupported');
    const { phase } = installer.state();
    if (phase === 'downloading' || phase === 'installing')
      return { failed: 'stop', restart: false };
    const state = join(deps.packages.states, name);
    const platforms = deps.packages.platforms(name);
    let restart = false;
    let step: MusicUninstallStep = 'stop';
    try {
      // Windows 上删不掉正在用的文件：先停包再删
      const loaded = deps.packages.detach(name);
      if (loaded) {
        restart = loaded.source.resident?.() ?? false;
        await loaded.source.dispose();
      }
      for (const cache of deps.caches) cache.clear();
      step = 'files';
      await installer.remove();
      const retained = loaded?.source.retained;
      if (retained !== undefined) await removeExcept(state, join(state, retained));
      else if (loaded) await rm(state, REMOVE);
      await deps.packages.forget?.(name, input.sources);
      deps.store.remove(platforms);
      step = 'favorites';
      if (input.favorites) await deps.favorites.removePlatforms(platforms);
      step = 'sources';
      if (input.sources) await rm(state, REMOVE);
      return { failed: null, restart };
    } catch {
      return { failed: step, restart };
    }
  }

  return {
    /** 卸载以外的请求经这里执行；`task` 拿到的信号在卸载开始时撤销 */
    async run<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
      while (held) await held.catch(() => {});
      const job = task(cancel.signal);
      active.add(job);
      try {
        return await job;
      } finally {
        active.delete(job);
      }
    },
    /** 按顺序做完各步；正在下载或安装的组件停不下来，答停在 `stop` */
    async uninstall(input: MusicUninstallRequest): Promise<MusicUninstallResult> {
      while (held) await held.catch(() => {});
      cancel.abort();
      cancel = new AbortController();
      const job = Promise.allSettled([...active]).then(() => steps(input));
      held = job;
      try {
        return await job;
      } finally {
        if (held === job) held = null;
      }
    },
  };
}
