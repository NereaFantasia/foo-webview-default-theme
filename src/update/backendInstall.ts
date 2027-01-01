import type { fb } from 'foo-webview-sdk/bridge';
import { checkNodeRuntime, type RuntimeCheckHost } from '../server/runtimeCheck.ts';
import {
  BACKEND_MANIFEST_FILE,
  readBackendManifest,
  readRuntimeManifest,
} from './backendManifest.ts';
import { isSha256, sha256, type ReleaseFile } from './contract.ts';
import {
  componentDirectories,
  freshComponentDirectory,
  verifiedLocal,
  type ComponentInstallOptions,
} from './componentFiles.ts';
import { json, record, versionRef, type VersionRef } from './loaderContract.ts';
import {
  installNodeRuntime,
  readPlatformHints,
  runtimeRunsOn,
  type InstalledRuntime,
  type PlatformHints,
  type RuntimeInstallHost,
} from './nodeRuntime.ts';
import { fetchVerified, type ReleaseHttp } from './releaseFetch.ts';
import type { TemplateFiles } from './templateFiles.ts';
import { readZip } from './zipArchive.ts';

export interface InstalledBackend {
  readonly directory: string;
  readonly entry: string;
  readonly runtime: InstalledRuntime;
}

/** 目录里的文件与安装标记记下的哈希逐个一致；读不出时抛错 */
async function filesIntact(
  files: TemplateFiles,
  directory: string,
  hashes: Readonly<Record<string, unknown>>,
  options: Pick<ComponentInstallOptions, 'pause'>,
): Promise<boolean> {
  for (const [file, expected] of Object.entries(hashes)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file) || typeof expected !== 'string') return false;
    const bytes = await files.readBytes(`${directory}/${file}`);
    if (!bytes || (await sha256(bytes)) !== expected) return false;
    await options.pause();
  }
  return true;
}

/** 后端包解压到独立目录；入口与每个文件读回一致后才发布安装标记。 */
export async function installBackend(
  files: TemplateFiles,
  host: { readonly file: Pick<typeof fb.file, 'list'>; readonly http: ReleaseHttp },
  version: string,
  bundle: ReleaseFile,
  runtime: InstalledRuntime,
  options: ComponentInstallOptions,
): Promise<InstalledBackend> {
  const location = (directory: string): InstalledBackend => ({
    directory,
    entry: `${directory}/server.cjs`,
    runtime,
  });
  for (const name of await componentDirectories(files, host.file, 'be', options.current)) {
    if (!versionRef({ v: version, dir: name })) continue;
    const directory = `be/${name}`;
    const marker = json(await files.readText(`${directory}/installed.json`));
    if (
      !record(marker) ||
      marker.schema !== 1 ||
      marker.version !== version ||
      marker.bundleSha256 !== bundle.sha256 ||
      !record(marker.runtime) ||
      marker.runtime.directory !== runtime.directory ||
      marker.runtime.sha256 !== runtime.sha256 ||
      !record(marker.files) ||
      typeof marker.files['server.cjs'] !== 'string'
    )
      continue;
    const installed = location(directory);
    const usable = options.trustMarker
      ? await files.exists(installed.entry)
      : await filesIntact(files, directory, marker.files, options);
    if (usable) return installed;
  }
  const answer = await fetchVerified(host.http, bundle.url, { ...bundle, limit: bundle.size });
  options.current();
  if (!answer.ok) throw new Error(`后端下载失败：${answer.problem}`);
  const zip = await readZip(answer.value);
  if (
    !zip.ok ||
    !zip.files.some((file) => file.path === 'server.cjs') ||
    zip.files.some(
      (file) =>
        !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file.path) ||
        file.path.toLowerCase() === 'installed.json',
    )
  )
    throw new Error('后端包结构无效');
  const directory = await freshComponentDirectory(files, `be/${version}`, options);
  files.path(`${directory}/installed.json`, true);
  for (const file of zip.files) files.path(`${directory}/${file.path}`);
  const hashes: Record<string, string> = {};
  for (const file of zip.files) {
    hashes[file.path] = await sha256(file.bytes);
    await files.writeBytes(`${directory}/${file.path}`, file.bytes);
    await options.pause();
  }
  for (const file of zip.files) {
    const stored = await files.readBytes(`${directory}/${file.path}`);
    if (!stored || (await sha256(stored)) !== hashes[file.path])
      throw new Error('后端文件校验失败');
    await options.pause();
  }
  await files.writeText(
    `${directory}/installed.json`,
    JSON.stringify({
      schema: 1,
      version,
      bundleSha256: bundle.sha256,
      files: hashes,
      runtime,
    }),
    { atomic: true },
  );
  return location(directory);
}

/**
 * 核对已装好的后端与运行时的文件内容，都完好时答 true。后端正在用这些文件，所以只作废安装标记，
 * 由下次启动重装。运行时读不出也作废，下次启动会先完整核对一遍，完好的不重装
 */
export async function recheckBackend(
  files: TemplateFiles,
  { directory, runtime }: InstalledBackend,
  options: ComponentInstallOptions,
): Promise<boolean> {
  const markerOf = async (path: string) => json(await files.readText(`${path}/installed.json`));
  const discard = (path: string) =>
    files.writeText(`${path}/installed.json`, '{}', { atomic: true });
  const own = await markerOf(directory);
  const intact =
    record(own) && record(own.files) && (await filesIntact(files, directory, own.files, options));
  if (!intact) await discard(directory);
  const node = await markerOf(runtime.directory);
  const runnable =
    record(node) &&
    typeof node.size === 'number' &&
    (await verifiedLocal(options, runtime.executable, { size: node.size, sha256: runtime.sha256 }));
  if (!runnable) await discard(runtime.directory);
  return intact && runnable;
}

export type BackendInstallProgress =
  | { readonly phase: 'preparing' | 'installing' }
  | { readonly phase: 'runtime'; readonly completed: number; readonly total: number };

export interface PrepareBackendOptions extends Omit<ComponentInstallOptions, 'progress'> {
  readonly platform?: () => Promise<PlatformHints | null>;
  readonly report?: (progress: BackendInstallProgress) => void;
}

/**
 * 按已安装前端自带的描述装好同版本的后端与它要的运行时，已装好的直接复用。前端没有后端描述时答
 * `off`，系统确定运行不了运行时时答 `unsupported`，两种情况都不下载后端与运行时
 */
export async function prepareBackend(
  files: TemplateFiles,
  host: RuntimeInstallHost & RuntimeCheckHost,
  frontend: VersionRef,
  options: PrepareBackendOptions,
): Promise<InstalledBackend | 'off' | 'unsupported'> {
  const { current, report = () => {} } = options;
  const directory = `fe/${frontend.dir}`;
  const marker = json(await files.readText(`${directory}/installed.json`));
  if (!record(marker) || !record(marker.files)) throw new Error('无法读取前端安装信息');
  const expected = marker.files[BACKEND_MANIFEST_FILE];
  if (expected === undefined) return 'off';
  if (!isSha256(expected)) throw new Error('后端描述缺少校验信息');
  report({ phase: 'preparing' });
  const bytes = await files.readBytes(`${directory}/${BACKEND_MANIFEST_FILE}`);
  if (!bytes || bytes.length > 256 * 1024 || (await sha256(bytes)) !== expected)
    throw new Error('后端描述校验失败');
  const manifest = readBackendManifest(new TextDecoder().decode(bytes), frontend.v);
  if (!manifest) throw new Error('后端描述不兼容');
  current();
  const cache = `state/runtime-${manifest.runtime.sha256.slice(0, 16)}.json`;
  files.path(cache, true);
  const cached = await files.readBytes(cache);
  let runtimeBytes = cached;
  if (
    !cached ||
    cached.length !== manifest.runtime.size ||
    (await sha256(cached)) !== manifest.runtime.sha256
  ) {
    current();
    const fetched = await fetchVerified(host.http, manifest.runtime.url, {
      ...manifest.runtime,
      limit: manifest.runtime.size,
    });
    current();
    if (!fetched.ok) throw new Error(`运行时清单下载失败：${fetched.problem}`);
    runtimeBytes = fetched.value;
    // 宿主文本写入会转换换行；哈希绑定原始字节，缓存必须按二进制原子写入。
    await files.writeBytes(cache, runtimeBytes, { atomic: true });
  }
  const runtimeManifest = readRuntimeManifest(new TextDecoder().decode(runtimeBytes ?? undefined));
  if (!runtimeManifest) throw new Error('运行时清单无效');
  const hints = await (options.platform ?? readPlatformHints)();
  current();
  if (!runtimeRunsOn(runtimeManifest.arch, hints)) return 'unsupported';
  report({ phase: 'runtime', completed: 0, total: runtimeManifest.parts.length });
  const runtime = await installNodeRuntime(files, host, runtimeManifest, {
    ...options,
    progress: (completed, total) => report({ phase: 'runtime', completed, total }),
    selfTest: (runtime) =>
      checkNodeRuntime(
        host,
        { ...runtime, directory: files.directory, executable: files.path(runtime.executable) },
        current,
      ),
  });
  current();
  report({ phase: 'installing' });
  return installBackend(files, host, manifest.version, manifest.backend, runtime, options);
}
