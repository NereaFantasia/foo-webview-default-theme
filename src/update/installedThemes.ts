import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';
import { isNightlyVersion } from '../kit/nightlyVersion.ts';
import { compareVersions } from './contract.ts';
import { json, marker, versionRef, type VersionRef } from './loaderContract.ts';
import type { TemplateFiles } from './templateFiles.ts';
import { loadFailedReleases } from './updateState.ts';

export interface ListingHost {
  readonly file: Pick<typeof fb.file, 'list'>;
}

/** 模板目录下某个子目录的内容；目录不存在或读不出时为空 */
export async function listing(files: TemplateFiles, host: ListingHost, relative: string) {
  const target = relative ? files.path(relative) : files.directory;
  const answer = await settle(() => host.file.list(target));
  return answer && answer.success !== false ? answer : { files: [], directories: [] };
}

export interface InstalledTheme {
  readonly ref: VersionRef;
  /** 来自哪一份发行；手动解压的安装包没有时为 null */
  readonly releaseSha256: string | null;
}

/** 本机装好的主题，从新到旧。没装完的不算 */
export async function installedThemes(
  files: TemplateFiles,
  host: ListingHost,
): Promise<InstalledTheme[]> {
  const found: InstalledTheme[] = [];
  for (const dir of (await listing(files, host, 'fe')).directories) {
    const ref = versionRef({ v: dir.split('_')[0], dir });
    const installed = ref && marker(json(await files.readText(`fe/${dir}/installed.json`)), ref);
    if (installed) found.push({ ref, releaseSha256: installed.releaseSha256 });
  }
  return found.sort((a, b) => compareVersions(b.ref.v, a.ref.v) ?? 0);
}

/**
 * 用每日构建时留在本机、供换回用的正式版，取最新的一份。在本机启动失败过的与 `revoked` 里的不算；
 * 正在用正式版或没有时为 null
 */
export async function keptStable(
  files: TemplateFiles,
  host: ListingHost,
  running: VersionRef,
  revoked: readonly string[] = [],
): Promise<VersionRef | null> {
  if (!isNightlyVersion(running.v)) return null;
  const failed = await loadFailedReleases(files);
  const found = (await installedThemes(files, host)).find(
    ({ ref, releaseSha256 }) =>
      !isNightlyVersion(ref.v) &&
      !revoked.includes(ref.v) &&
      !failed.some((item) => item.v === ref.v && item.releaseSha256 === releaseSha256),
  );
  return found?.ref ?? null;
}
