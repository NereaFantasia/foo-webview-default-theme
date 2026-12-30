import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isNightlyVersion } from '../../src/kit/nightlyVersion.ts';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord } from '../../src/server/musicObjects.ts';
import { MUSIC_SOURCE_PROTOCOL } from '../../src/server/musicSource.ts';
import type { MusicComponentEntry, NcmComponentState } from '../../src/server/ncmComponent.ts';
import {
  BUILT_IN_KEYS,
  NIGHTLY_KEYS,
  compareVersions,
  type PublishedKey,
} from '../../src/update/contract.ts';
import {
  INITIAL_TRUST,
  acceptRoot,
  readTrustState,
  type TrustState,
} from '../../src/update/rootTrust.ts';
import {
  COMPONENT_MARKER,
  componentDirectory,
  componentPackage,
  startComponentInstall,
  type ComponentInstall,
  type ComponentPackage,
} from './componentInstall.ts';
import type { ComponentUninstallDeps } from './componentUninstall.ts';
import { LEGACY_NAMES, migrateLegacy, removeLegacy } from './legacyComponents.ts';
import { openModuleLoads } from './moduleLoads.ts';
import {
  SOURCE_MANIFEST,
  loadSourcePackage,
  loadSourcePackages,
  ordered,
  type LoadedSource,
  type SourceHooks,
} from './sourcePackages.ts';
import { writeStateFile } from './stateFile.ts';

/** 随后端发布的来源包，以及它们装在哪 */
export interface SourcePackagesOptions {
  /** 各包各版本装在 `<名字>-<版本>` */
  readonly components: string;
  readonly descriptors: readonly ComponentPackage[];
  readonly fetch?: typeof fetch;
  /** 换成来源包之前托管 lxserver 的数据目录，换包时复制进 lxserver 包的状态目录 */
  readonly legacyLxData?: string;
  /** 线上目录验签用的内置公钥，测试时替换 */
  readonly keys?: readonly PublishedKey[];
  readonly nightlyKeys?: readonly PublishedKey[];
}

interface InstalledSourcesDeps {
  /** 后端状态目录 */
  readonly state: string;
  /** 各包状态目录的上级 */
  readonly states: string;
  readonly hooks: SourceHooks;
  /** 构建好的来源包目录，直接加载，不经安装；同名的已装包不再加载 */
  readonly directories: readonly string[];
  readonly bundled: SourcePackagesOptions | undefined;
  /** 已加载的包，与分派共用；装好的包加进这里 */
  readonly packages: LoadedSource[];
}

interface InstalledVersion {
  readonly version: string;
  readonly directory: string;
}

const CATALOG_FILE = 'music-modules.v1.json';
const LOADS_FILE = 'module-loads.v1.json';
const NOTHING: NcmComponentState = { package: null, phase: 'missing', received: 0, failure: null };

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
const packagesOf = (modules: readonly unknown[]) =>
  modules.flatMap((item) => componentPackage(item) ?? []);

/** 装好的来源包与各自的版本；没有包说明的旧组件不算 */
async function installedVersions(components: string): Promise<Map<string, InstalledVersion[]>> {
  const found = new Map<string, InstalledVersion[]>();
  const entries = await readdir(components).catch(() => []);
  for (const entry of entries) {
    const [, name, version] = /^([a-z]{2,16})-(\d+\.\d+\.\d+)$/.exec(entry) ?? [];
    if (!name || !version) continue;
    const directory = join(components, entry);
    if (![COMPONENT_MARKER, SOURCE_MANIFEST].every((file) => existsSync(join(directory, file))))
      continue;
    found.set(name, [...(found.get(name) ?? []), { version, directory }]);
  }
  return found;
}

/**
 * 来源包的安装与更新：可以下载哪些版本、装了哪些、正在用哪一个
 *
 * 可以下载的取自随后端发布的描述与线上目录，每个包取协议版本相同的最新一项。渠道是每日构建时，
 * 线上目录另含每日构建清单里的模块。已装的包更新时，
 * 新版本装进另一个目录，下次启动才换上：正在播放的音频经旧包取流，两份包同时运行还会争用状态目录
 */
export async function startInstalledSources(deps: InstalledSourcesDeps) {
  const { state, states, hooks, packages } = deps;
  const components = deps.bundled?.components ?? '';
  const descriptors = (deps.bundled?.descriptors ?? []).filter((descriptor) => {
    if (descriptor.protocol === MUSIC_SOURCE_PROTOCOL) return true;
    console.error(`来源包 ${descriptor.name} 的协议版本不符，不提供下载`);
    return false;
  });
  const catalogFile = join(state, CATALOG_FILE);
  /** 线上目录里的描述，含协议版本不符的 */
  let catalog: readonly ComponentPackage[] = [];
  /** 每日构建的清单原文与其中的模块。存原文是为了每次都重新验签，它的公钥吊销后不再提供这些模块 */
  let nightly: { readonly root: string; readonly packages: readonly ComponentPackage[] } | null =
    null;
  /** 渠道是正式版：有正式版可用时不用每日构建的模块，已装的也换回来 */
  let stableOnly = false;
  await readCatalog();
  const loads = await openModuleLoads(join(state, LOADS_FILE));
  /** 正在用的已装版本；开发时直接加载的包不在内 */
  const using = new Map<string, string>();
  /** 装好了却加载不了的目录 */
  const unloadable = new Set<string>();
  const installers = new Map<string, ComponentInstall>();
  /** 换包后要删的旧组件目录，键是包名 */
  const retiring = new Map<string, readonly string[]>();

  /** 读不出时这次启动只用随后端发布的描述，文件留着，收到新目录时才覆盖 */
  async function readCatalog(): Promise<void> {
    try {
      const saved = await readJson(catalogFile);
      if (!isRecord(saved)) return;
      if (Array.isArray(saved.modules)) catalog = packagesOf(saved.modules);
      stableOnly = saved.nightly === null;
      if (typeof saved.nightly === 'string') nightly = await readNightly(saved.nightly);
    } catch (error) {
      if (!(isRecord(error) && error.code === 'ENOENT'))
        console.error(`线上模块目录读不出：${reasonOf(error)}`);
    }
  }

  /** 更新器存下的信任集；没有或读不懂时为 null */
  async function readTrust(): Promise<{ stable: TrustState; nightly: TrustState } | null> {
    const saved = await readJson(join(state, 'update-state.json')).catch(() => null);
    const stable = isRecord(saved) ? readTrustState(saved.trust) : null;
    if (!isRecord(saved) || !stable) return null;
    return { stable, nightly: readTrustState(saved.nightly) ?? INITIAL_TRUST };
  }

  /** 每日构建的钥只管每日构建：清单里别的版本号一律不认。验签不过时为 null */
  async function readNightly(root: string): Promise<typeof nightly> {
    const trust = await readTrust();
    if (!trust) return null;
    // 每日构建的钥在正式版的清单里吊销
    const revokedKeys = [...new Set([...trust.nightly.revokedKeys, ...trust.stable.revokedKeys])];
    const keys = deps.bundled?.nightlyKeys ?? NIGHTLY_KEYS;
    const decision = await acceptRoot({ ...trust.nightly, revokedKeys }, root, keys);
    if (decision.kind !== 'accepted') {
      console.error(`每日构建的模块目录没有通过验签：${decision.kind}`);
      return null;
    }
    const packages = packagesOf(decision.payload.modules);
    return { root, packages: packages.filter((item) => isNightlyVersion(item.version)) };
  }

  /** 版本的先后，应当用的在前：渠道是正式版时正式版的在前，其余从新到旧 */
  function order(a: string, b: string): number {
    const channel = stableOnly ? Number(isNightlyVersion(a)) - Number(isNightlyVersion(b)) : 0;
    return channel || (compareVersions(b, a) ?? 0);
  }

  /** 按现有的描述备好各包的安装器；正在下载或安装的不换，装完后仍按原来的版本算 */
  function offer(): void {
    const wanted = new Map<string, ComponentPackage>();
    for (const item of [...descriptors, ...catalog, ...(nightly?.packages ?? [])]) {
      if (item.protocol !== MUSIC_SOURCE_PROTOCOL) continue;
      const held = wanted.get(item.name);
      if (!held || order(item.version, held.version) < 0) wanted.set(item.name, item);
    }
    for (const [name, item] of wanted) {
      const held = installers.get(name)?.state();
      if (held?.phase === 'downloading' || held?.phase === 'installing') continue;
      if (held?.package?.version === item.version) continue;
      const directory = componentDirectory(components, name, item.version);
      installers.set(
        name,
        startComponentInstall({
          components,
          package: item,
          unloadable: unloadable.has(directory) || loads.suspect(directory),
          ...(deps.bundled?.fetch ? { fetch: deps.bundled.fetch } : {}),
          onInstalled: async () => {
            if (using.has(name)) return true;
            const loaded = await attach(name, { version: item.version, directory });
            if (loaded) void retire(name);
            return loaded;
          },
        }),
      );
    }
  }

  /** 把旧组件的状态复制进包的状态目录，包启动时要读，所以先于加载；开发时直接加载的包也用得上 */
  async function migrate(): Promise<void> {
    for (const name of LEGACY_NAMES) {
      try {
        const lxData = deps.bundled?.legacyLxData ?? null;
        const { needed, old } = await migrateLegacy(name, { state, states, components, lxData });
        if (needed) retiring.set(name, old);
      } catch (error) {
        console.error(`旧组件 ${name} 没有换成新包：${reasonOf(error)}`);
      }
    }
  }
  async function retire(name: string): Promise<void> {
    const old = retiring.get(name);
    if (!old) return;
    retiring.delete(name);
    await removeLegacy(old).catch(() => {});
  }

  const running = (name: string) => packages.some((item) => item.name === name);

  /** 装好的包立刻加载，答这个包能否使用；加载不了时记一条日志，这个包不提供平台 */
  async function attach(name: string, installed: InstalledVersion): Promise<boolean> {
    if (running(name)) return true;
    await loads.begin(installed.directory);
    try {
      packages.push(await loadSourcePackage(installed.directory, states, hooks));
      using.set(name, installed.version);
      ordered(packages);
      return true;
    } catch (error) {
      console.error(`来源包 ${name} 没有加载：${reasonOf(error)}`);
      return false;
    } finally {
      await loads.clear(installed.directory);
    }
  }

  /**
   * 按 `order` 的先后试，用第一个能加载的，其后不再需要的随后删掉。上次没能加载完的排到最后；
   * 上次启动因此断掉时，这次各模块的每日构建也都排到最后，不必逐个试出坏的。开发时直接加载的包
   * 不看已装的版本
   */
  async function load(name: string, found: readonly InstalledVersion[]): Promise<void> {
    if (running(name)) return;
    const last = ({ directory, version }: InstalledVersion) =>
      Number(loads.suspect(directory) || (loads.cutShort && isNightlyVersion(version)));
    const versions = [...found].sort((a, b) => last(a) - last(b) || order(a.version, b.version));
    for (const [at, installed] of versions.entries()) {
      if (loads.exhausted(installed.directory) || !(await attach(name, installed))) {
        unloadable.add(installed.directory);
        continue;
      }
      const rest = versions.slice(at + 1);
      // 用每日构建时留一份正式版，换回时不必下载
      const kept = isNightlyVersion(installed.version)
        ? rest.find((item) => !isNightlyVersion(item.version))
        : undefined;
      // 只是这次先不用的每日构建也留着，下次启动照常换上
      const unused = rest
        .map((item) => item.directory)
        .filter((path) => path !== kept?.directory && (!loads.cutShort || loads.suspect(path)));
      void removeLegacy(unused).catch(() => {});
      return;
    }
  }

  await migrate();
  packages.push(...(await loadSourcePackages(deps.directories, states, hooks)));
  for (const [name, versions] of await installedVersions(components)) await load(name, versions);
  offer();
  // 有这个包的描述时下载新包，装好后删旧组件目录。新包加载不了时不在每次启动重新下载，由用户重试
  for (const name of [...retiring.keys()]) {
    const installer = installers.get(name);
    if (using.has(name)) await retire(name);
    else if (installer?.state().failure === null) installer.install();
  }

  function entry(name: string): MusicComponentEntry {
    const offered = installers.get(name)?.state();
    const installed = using.get(name) ?? null;
    if (installed === null) {
      const found = offered ?? { ...NOTHING, phase: running(name) ? 'installed' : 'missing' };
      // 加载不了又没有旧版本可用：按没装答复，界面写明原因并可以重新下载
      if (found.failure === 'load')
        return { name, ...found, phase: 'missing', installed: null, update: null };
      const version = found.phase === 'installed' ? (found.package?.version ?? null) : null;
      return { name, ...found, installed: version, update: null };
    }
    const version = offered?.package?.version;
    const replaces = version !== undefined && order(version, installed) < 0;
    return {
      ...NOTHING,
      name,
      package: offered?.package ?? null,
      phase: 'installed',
      installed,
      update: replaces && offered ? offered : null,
      ...(replaces && compareVersions(version, installed) === -1 && { revert: true }),
    };
  }

  return {
    /** 可以下载的包与已加载的包，各一项 */
    components: () =>
      [...new Set([...installers.keys(), ...packages.map((item) => item.name)])].map(entry),
    /** 在后台下载安装；已装的包装的是新版本，没有新版本时什么都不做 */
    install(name: string): MusicComponentEntry {
      const installer = installers.get(name);
      if (!installer) throw new MusicError('unsupported');
      const version = installer.state().package?.version;
      if (version) void loads.clear(componentDirectory(components, name, version));
      if (!using.has(name) || entry(name).update) installer.install();
      return entry(name);
    },
    /**
     * 收下页面取到的根清单，改用其中的模块目录；验签不过或序号更旧时答请求无效。
     * 存不下时这次启动照用，下次由页面再交一次
     *
     * `nightlyRoot` 是每日构建的清单：渠道是正式版时传 null，改用正式版的模块；没取到时省略，沿用上次的
     */
    async accept(root: string, nightlyRoot?: string | null): Promise<void> {
      const trust = await readTrust();
      const decision =
        trust && (await acceptRoot(trust.stable, root, deps.bundled?.keys ?? BUILT_IN_KEYS));
      if (decision?.kind !== 'accepted') throw new MusicError('invalid-request');
      const { modules } = decision.payload;
      const text = nightlyRoot === undefined ? nightly?.root : nightlyRoot;
      if (nightlyRoot !== undefined) stableOnly = nightlyRoot === null;
      catalog = packagesOf(modules);
      nightly = text ? await readNightly(text) : null;
      offer();
      const channel = stableOnly ? { nightly: null } : nightly && { nightly: nightly.root };
      const saved = { schema: 1, modules, ...channel };
      await writeStateFile(catalogFile, saved).catch((error: unknown) =>
        console.error(`线上模块目录没有存下：${reasonOf(error)}`),
      );
    },
    /** 供卸载用：删掉这个包的所有版本；开发时直接加载的包为 null */
    installer(name: string): ReturnType<ComponentUninstallDeps['packages']['installer']> {
      const installer = installers.get(name);
      if (!installer && !using.has(name)) return null;
      return {
        state: () => installer?.state() ?? NOTHING,
        async remove() {
          await installer?.remove();
          const versions = (await installedVersions(components)).get(name) ?? [];
          await removeLegacy(versions.map((item) => item.directory));
          using.delete(name);
        },
      };
    },
    dispose(): void {
      for (const installer of installers.values()) installer.dispose();
    },
  };
}
