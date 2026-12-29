import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MUSIC_PLATFORMS, type MusicPlatform } from '../../src/server/musicObjects.ts';
import type { NcmComponentState, NcmInstallFailure } from '../../src/server/ncmComponent.ts';
import { readZip } from '../../src/update/zipArchive.ts';

/**
 * 来源包的发布描述：随后端发布，写在 `<名字>.json` 里。
 * 包含版本、下载端点、校验哈希与安装大小限制
 */
export interface ComponentPackage {
  /** 包名，即组件目录的前缀 */
  readonly name: string;
  readonly version: string;
  /** 包与后端之间接口的版本，与 `MUSIC_SOURCE_PROTOCOL` 不同时后端不提供下载 */
  readonly protocol: number;
  /** 这个包提供的平台 */
  readonly platforms: readonly MusicPlatform[];
  readonly url: string;
  readonly size: number;
  readonly sha256: string;
  readonly unpackedSize: number;
  readonly licenses: readonly string[];
}

export const COMPONENT_MARKER = 'installed.json';
const MAX_SIZE = 128 * 1024 * 1024;
const MAX_UNPACKED = 256 * 1024 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function size(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= limit;
}

/** `name` 是描述文件名里的包名，描述里写的要与它一致 */
export function readComponentPackage(text: string, name: string): ComponentPackage | null {
  try {
    const found = componentPackage(JSON.parse(text));
    return found?.name === name ? found : null;
  } catch {
    return null;
  }
}

/** 核对一项包描述；平台里有这个后端不认识的，整项不收 */
export function componentPackage(value: unknown): ComponentPackage | null {
  if (
    !record(value) ||
    value.format !== 1 ||
    typeof value.name !== 'string' ||
    !/^[a-z]{2,16}$/.test(value.name) ||
    typeof value.version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(value.version) ||
    typeof value.url !== 'string' ||
    !value.url.startsWith('https://') ||
    !size(value.size, MAX_SIZE) ||
    typeof value.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.sha256) ||
    !size(value.unpackedSize, MAX_UNPACKED) ||
    typeof value.protocol !== 'number' ||
    !Number.isSafeInteger(value.protocol) ||
    value.protocol < 1 ||
    !Array.isArray(value.platforms) ||
    !Array.isArray(value.licenses) ||
    value.licenses.length > 100
  )
    return null;
  const offered: readonly unknown[] = value.platforms;
  const platforms = MUSIC_PLATFORMS.filter((platform) => offered.includes(platform));
  if (!platforms.length || platforms.length !== offered.length) return null;
  const licenses = value.licenses.filter(
    (item): item is string => typeof item === 'string' && /^\S.{0,126}$/.test(item),
  );
  if (licenses.length !== value.licenses.length) return null;
  try {
    new URL(value.url);
  } catch {
    return null;
  }
  return {
    name: value.name,
    version: value.version,
    protocol: value.protocol,
    platforms,
    url: value.url,
    size: value.size,
    sha256: value.sha256,
    unpackedSize: value.unpackedSize,
    licenses,
  };
}

/** 包含版本号的组件安装路径；升级时并存隔离，避免就地覆盖正在运行的实例 */
export function componentDirectory(components: string, name: string, version: string): string {
  return join(components, `${name}-${version}`);
}

class InstallFailure extends Error {
  readonly reason: NcmInstallFailure;
  constructor(reason: NcmInstallFailure) {
    super(reason);
    this.reason = reason;
  }
}

export interface ComponentInstallOptions {
  /** 扩展组件根目录 */
  readonly components: string;
  readonly package: ComponentPackage | null;
  /** 这个版本装好了却加载不了：状态带上 `load`，再安装时换掉原有的目录 */
  readonly unloadable?: boolean;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  /** 装好后加载这一版，答能否使用；答假时状态带上 `load`。由当前进程或并发进程完成均触发 */
  readonly onInstalled?: () => Promise<boolean>;
}

export type ComponentInstall = ReturnType<typeof startComponentInstall>;

export function startComponentInstall(options: ComponentInstallOptions) {
  const component = options.package;
  const target = component
    ? componentDirectory(options.components, component.name, component.version)
    : null;
  const lifetime = new AbortController();
  const installed = () => target !== null && existsSync(join(target, COMPONENT_MARKER));
  let phase: NcmComponentState['phase'] = installed() ? 'installed' : 'missing';
  let received = 0;
  let failure: NcmInstallFailure | null =
    options.unloadable && phase === 'installed' ? 'load' : null;
  let running = false;

  // 全量下载至内存校验 SHA-256 后解压；中断后重新完整下载
  async function download(source: ComponentPackage): Promise<Uint8Array<ArrayBuffer>> {
    const signal = AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(options.timeoutMs ?? 10 * 60 * 1000),
    ]);
    const bytes = new Uint8Array(source.size);
    const hash = createHash('sha256');
    try {
      const response = await (options.fetch ?? fetch)(source.url, { signal });
      if (!response.ok || !response.body) throw new InstallFailure('download');
      const reader = response.body.getReader();
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        if (received + chunk.value.length > source.size) {
          void reader.cancel();
          throw new InstallFailure('verify');
        }
        bytes.set(chunk.value, received);
        received += chunk.value.length;
        hash.update(chunk.value);
      }
    } catch (error) {
      throw error instanceof InstallFailure ? error : new InstallFailure('download');
    }
    if (received !== source.size || hash.digest('hex') !== source.sha256)
      throw new InstallFailure('verify');
    return bytes;
  }

  /** 解压至临时目录并写入安装凭证文件后原子重命名，保证安装完整性 */
  async function extract(source: ComponentPackage, bytes: Uint8Array<ArrayBuffer>, into: string) {
    const reading = await readZip(bytes);
    if (!reading.ok) throw new InstallFailure('verify');
    const temp = join(
      options.components,
      `.${source.name}-${source.version}-${randomBytes(4).toString('hex')}`,
    );
    try {
      for (const file of reading.files) {
        const path = join(temp, ...file.path.split('/'));
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, file.bytes, { flag: 'wx' });
      }
      const marker = { format: 1, version: source.version, sha256: source.sha256 };
      await writeFile(join(temp, COMPONENT_MARKER), JSON.stringify(marker) + '\n', { flag: 'wx' });
      // 卸载删到一半时留下的目录没有安装凭证，先删掉，否则改名会失败
      if (!installed()) await rm(into, { recursive: true, force: true, maxRetries: 3 });
      await rename(temp, into);
    } catch {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
      // 重命名冲突：并发后端进程已先完成同版本安装
      if (!installed()) throw new InstallFailure('write');
    }
  }

  async function run(source: ComponentPackage, into: string): Promise<void> {
    const replacing = failure === 'load';
    running = true;
    phase = 'downloading';
    received = 0;
    failure = null;
    try {
      if (replacing || !installed()) {
        const bytes = await download(source);
        phase = 'installing';
        if (replacing) await rm(join(into, COMPONENT_MARKER), { force: true, maxRetries: 3 });
        await extract(source, bytes, into);
      }
      // 加载完才算装好：页面见到装好后随即重读平台
      if ((await options.onInstalled?.()) === false) failure = 'load';
      phase = 'installed';
    } catch (error) {
      phase = 'missing';
      failure = error instanceof InstallFailure ? error.reason : 'write';
    } finally {
      running = false;
    }
  }

  return {
    state(): NcmComponentState {
      return {
        package: component && {
          version: component.version,
          size: component.size,
          unpackedSize: component.unpackedSize,
          licenses: component.licenses,
        },
        phase,
        received,
        failure,
      };
    },
    /** 触发后台异步安装；若已就绪、正在执行或未声明组件包则忽略请求 */
    install(): void {
      if (!component || !target || running || (phase === 'installed' && failure !== 'load')) return;
      void run(component, target);
    },
    /**
     * 删除组件目录，回到可以重新下载的状态；下载或安装进行中时不要调用。
     * 先删安装凭证：目录删到一半失败时，剩下的文件不会被当成装好的组件
     */
    async remove(): Promise<void> {
      phase = 'missing';
      received = 0;
      failure = null;
      if (!target) return;
      await rm(join(target, COMPONENT_MARKER), { force: true, maxRetries: 3 });
      await rm(target, { recursive: true, force: true, maxRetries: 3 });
    },
    dispose(): void {
      lifetime.abort();
    },
  };
}
