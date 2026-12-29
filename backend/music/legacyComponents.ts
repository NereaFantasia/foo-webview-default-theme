import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { COMPONENT_MARKER } from './componentInstall.ts';
import { removeExcept } from './componentUninstall.ts';
import { SOURCE_MANIFEST } from './sourcePackages.ts';

/** 换成来源包之前就有的两个组件 */
export const LEGACY_NAMES = ['ncm', 'lxserver'] as const;
type LegacyName = (typeof LEGACY_NAMES)[number];
/** 换成来源包之前放在后端状态目录里的状态文件，名字在包的状态目录里不变 */
const LEGACY_FILES: Readonly<Record<LegacyName, readonly string[]>> = {
  ncm: ['music-netease.v1.json'],
  lxserver: ['music-source.v1.json', 'music-catalog.v1.json'],
};
/** 换成来源包之前网易云上游库的临时目录，在后端状态目录下 */
const LEGACY_NCM_TEMPORARY = 'ncm';
/** lxserver 包把托管程序的数据目录放在它状态目录的这个子目录 */
const LX_SERVER_DATA = 'server';
/** 旧托管数据目录里导入的音源 */
const LX_IMPORTED = join('data', 'users', 'source');
const REMOVE = { recursive: true, force: true, maxRetries: 3 } as const;

/** 目标已存在时不复制。先复制到临时名再改名，中途失败时不留下不完整的副本，下次启动会重新复制 */
async function copyOnce(from: string, to: string): Promise<void> {
  if (!existsSync(from) || existsSync(to)) return;
  const temporary = `${to}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await cp(from, temporary, { recursive: true });
    await rename(temporary, to);
  } catch (error) {
    await rm(temporary, REMOVE).catch(() => {});
    throw error;
  }
}

export interface LegacyPaths {
  /** 后端状态目录 */
  readonly state: string;
  /** 各包状态目录的上级 */
  readonly states: string;
  readonly components: string;
  /** 换成来源包之前托管 lxserver 的数据目录；没有时为 null */
  readonly lxData: string | null;
}

/** 装好了、却没有包说明的组件目录：换成来源包之前的旧组件，只有上游库 */
async function legacyDirectories(components: string, name: LegacyName): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(components);
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.startsWith(`${name}-`))
    .map((entry) => join(components, entry))
    .filter(
      (path) =>
        existsSync(join(path, COMPONENT_MARKER)) && !existsSync(join(path, SOURCE_MANIFEST)),
    );
}

/**
 * 有旧组件时（lxserver 另算存过自建连接）把旧状态复制进包的状态目录，答要不要装新包与要删的旧组件目录。
 * 包的状态目录里已有的文件不覆盖；旧文件留着，回滚的旧版本照样读得到
 */
export async function migrateLegacy(
  name: LegacyName,
  paths: LegacyPaths,
): Promise<{ readonly needed: boolean; readonly old: readonly string[] }> {
  const old = await legacyDirectories(paths.components, name);
  const connected = name === 'lxserver' && existsSync(join(paths.state, 'music-source.v1.json'));
  if (!old.length && !connected) return { needed: false, old };
  const target = join(paths.states, name);
  await mkdir(target, { recursive: true });
  for (const file of LEGACY_FILES[name])
    await copyOnce(join(paths.state, file), join(target, file));
  if (name === 'lxserver' && paths.lxData)
    await copyOnce(paths.lxData, join(target, LX_SERVER_DATA));
  return { needed: true, old };
}

/**
 * 卸载时删除换包前留给回滚的旧状态。旧状态还在时，下次启动会再次把它复制进包的状态目录并重新下载包。
 * 网易云的旧文件里还有登录凭据。旧托管数据目录里导入的音源只在 `sources` 为真时删除
 */
export async function forgetLegacy(
  name: string,
  paths: Pick<LegacyPaths, 'state' | 'lxData'>,
  sources: boolean,
): Promise<void> {
  if (name !== 'ncm' && name !== 'lxserver') return;
  for (const file of LEGACY_FILES[name]) await rm(join(paths.state, file), REMOVE);
  if (name === 'ncm') await rm(join(paths.state, LEGACY_NCM_TEMPORARY), REMOVE);
  else if (paths.lxData && sources) await rm(paths.lxData, REMOVE);
  else if (paths.lxData) await removeExcept(paths.lxData, join(paths.lxData, LX_IMPORTED));
}

export async function removeLegacy(old: readonly string[]): Promise<void> {
  for (const path of old) {
    // 先删安装凭证：删到一半失败时，剩下的文件不会再被当成装好的旧组件
    await rm(join(path, COMPONENT_MARKER), REMOVE);
    await rm(path, REMOVE);
  }
}
