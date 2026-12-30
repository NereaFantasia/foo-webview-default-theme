import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';
import { readBackendManifest } from './backendManifest.ts';
import { keptStable, listing } from './installedThemes.ts';
import {
  json,
  readPointer,
  record,
  sameVersion,
  versionRef,
  type VersionRef,
} from './loaderContract.ts';
import type { TemplateFiles } from './templateFiles.ts';

/**
 * 清理不再引用的前端版本目录。保留集是 current.json 与 last-good.json 引用的目录，加上这次运行在用的
 * 目录；用每日构建时另留最新的一份正式版，换回时不必下载。两份指针都读不出时不删任何目录。每个目录先删 `installed.json`，删成之后它就被当作不存在，
 * 再整个交给宿主后台删除；标记删不掉时整个目录跳过，删不掉的目录（被占用、带只读属性）留到下次启动。
 * 只碰名字像版本目录的子目录，用户自己放进来的东西不动。调用方要保证清理期间没有安装在进行。
 */

export type CleanupHost = {
  readonly file: Pick<typeof fb.file, 'list' | 'delete' | 'deleteAsync'>;
};

const VERSION_DIRECTORY = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:_[a-z0-9]{6})?$/;
const RUNTIME_DIRECTORY = /^node-[\d.]+-(?:x64|arm64)_[a-z0-9]{6}$/;
const PLUGIN_PAYLOAD = /^plugin-[0-9a-f]{16}$/;
/** 宿主原子写中断留下的临时文件，与 Node 自检写下的结果，之后都不会再读 */
const SPENT_FILE = /^(?:\.~\d+-\d+\.tmp|runtime-check-[0-9a-f-]{36}\.json)$/;

async function remove(files: TemplateFiles, host: CleanupHost, relative: string) {
  const answer = await settle(() => host.file.delete(files.path(relative), { moveToTrash: false }));
  return answer?.success === true || answer?.code === 'NOT_FOUND';
}
async function referenced(files: TemplateFiles, name: string): Promise<VersionRef[] | null> {
  try {
    return readPointer(json(await files.readText(name)))?.refs.slice() ?? null;
  } catch {
    return null;
  }
}

async function removeDirectories(
  files: TemplateFiles,
  host: CleanupHost,
  directories: readonly string[],
): Promise<void> {
  if (directories.length)
    await settle(() =>
      host.file.deleteAsync(
        directories.map((directory) => files.path(directory)),
        { moveToTrash: false },
      ),
    );
}

/** 两份指针与本次运行引用的前端所用的后端与运行时目录；不能确定时答 null */
async function usedComponents(
  files: TemplateFiles,
  host: CleanupHost,
  running: VersionRef,
): Promise<ReadonlySet<string> | null> {
  const current = readPointer(json(await files.readText('current.json')));
  if (!current) return null;
  const pending = versionRef(current.frontend.pending);
  const backends = [];
  for (const name of (await listing(files, host, 'be')).directories) {
    if (!VERSION_DIRECTORY.test(name)) continue;
    const marker = json(await files.readText(`be/${name}/installed.json`));
    if (record(marker) && record(marker.runtime) && typeof marker.runtime.directory === 'string')
      backends.push({
        directory: `be/${name}`,
        bundle: marker.bundleSha256,
        runtime: marker.runtime.directory,
      });
  }
  const used = new Set<string>();
  const kept = await keptStable(files, host, running);
  for (const ref of [
    running,
    ...current.refs,
    ...((await referenced(files, 'last-good.json')) ?? []),
    ...(kept ? [kept] : []),
  ]) {
    const text = await files.readText(`fe/${ref.dir}/backend.json`);
    const bundle = text === null ? null : readBackendManifest(text, ref.v)?.backend.sha256;
    const own = bundle ? backends.filter((backend) => backend.bundle === bundle) : [];
    if (!own.length && (sameVersion(running, ref) || sameVersion(pending, ref))) return null;
    for (const backend of own) used.add(backend.directory).add(backend.runtime);
  }
  return used;
}

/** `extra` 是另外要删的文件，例如已不再刷新的运行标记。返回交给宿主删除的目录名。 */
export async function cleanVersions(
  files: TemplateFiles,
  host: CleanupHost,
  running: VersionRef,
  extra: readonly string[] = [],
  check: () => void = () => {},
): Promise<string[]> {
  check();
  const current = await referenced(files, 'current.json');
  const good = await referenced(files, 'last-good.json');
  const doomed: string[] = [];
  if (current || good) {
    const keep = new Set([running, ...(current ?? []), ...(good ?? [])].map((ref) => ref.dir));
    const kept = await keptStable(files, host, running);
    if (kept) keep.add(kept.dir);
    for (const name of (await listing(files, host, 'fe')).directories) {
      check();
      if (!VERSION_DIRECTORY.test(name) || keep.has(name)) continue;
      if (await remove(files, host, `fe/${name}/installed.json`)) doomed.push(name);
    }
  }
  for (const folder of ['', 'state'])
    for (const name of (await listing(files, host, folder)).files) {
      check();
      if (SPENT_FILE.test(name)) await remove(files, host, folder ? `${folder}/${name}` : name);
    }
  for (const path of extra) {
    check();
    await remove(files, host, path);
  }
  check();
  await removeDirectories(
    files,
    host,
    doomed.map((name) => `fe/${name}`),
  );
  return doomed;
}

/**
 * 清理不再引用的后端、Node 运行时与组件安装包。保留集里每个前端对应的后端，以及这些后端所用的
 * 运行时留下；留下的运行时也删掉安装用的分块。`plugins` 是还用得上的组件安装包目录名。
 * 只能在本次运行的后端已连上之后调用，这时没有别处在安装后端或运行时。正在用的或待生效的版本
 * 找不到后端时，后端与运行时一概不删，已下载的分块留给它复用
 */
export async function cleanComponents(
  files: TemplateFiles,
  host: CleanupHost,
  running: VersionRef,
  plugins: readonly string[],
  check: () => void = () => {},
): Promise<void> {
  check();
  const doomed = (await listing(files, host, 'state')).directories
    .filter((name) => PLUGIN_PAYLOAD.test(name) && !plugins.includes(name))
    .map((name) => `state/${name}`);
  const keep = await usedComponents(files, host, running);
  if (keep) {
    for (const [folder, pattern] of [
      ['be', VERSION_DIRECTORY],
      ['rt', RUNTIME_DIRECTORY],
    ] as const)
      for (const name of (await listing(files, host, folder)).directories) {
        check();
        const directory = `${folder}/${name}`;
        if (!pattern.test(name) || keep.has(directory)) continue;
        if (await remove(files, host, `${directory}/installed.json`)) doomed.push(directory);
      }
    for (const directory of keep)
      if (directory.startsWith('rt/') && (await files.exists(`${directory}/.parts`)))
        doomed.push(`${directory}/.parts`);
  }
  check();
  await removeDirectories(files, host, doomed);
}
