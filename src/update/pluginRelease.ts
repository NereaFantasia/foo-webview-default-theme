import {
  BUILT_IN_KEYS,
  NIGHTLY_KEYS,
  compareVersions,
  isPluginVersion,
  isSha256,
  isStableVersion,
  type PluginArch,
  type PluginCandidate,
  type PublishedKey,
  type RootPayload,
} from './contract.ts';
import { isNightlyPlugin, isNightlyVersion } from '../kit/nightlyVersion.ts';
import { json, record } from './loaderContract.ts';
import { verifySignature } from './rootTrust.ts';

export const PLUGIN_FILES = ['foo_ui_webview2.dll', 'WebView2Loader.dll'] as const;
export type PluginFileName = (typeof PLUGIN_FILES)[number];
export interface PluginFile {
  readonly path: PluginFileName;
  readonly size: number;
  readonly sha256: string;
}
export interface PluginRelease {
  readonly format: 1;
  readonly component: 'foo_ui_webview2';
  readonly version: string;
  readonly arch: PluginArch;
  readonly updater: 1;
  readonly profileCompatible: true;
  readonly hosts: readonly string[];
  readonly previous: readonly string[];
  readonly themes: readonly string[];
  readonly files: readonly PluginFile[];
}

/**
 * 组件发行单独签名：正式版只认 `keys`，每日构建只认 `nightlyKeys`。宿主版本逐个列出，旧组件与主题按
 * `previousFits`、`themeFits` 判断
 */
export async function verifyPluginRelease(
  text: string,
  keys: readonly PublishedKey[] = BUILT_IN_KEYS,
  nightlyKeys: readonly PublishedKey[] = NIGHTLY_KEYS,
): Promise<PluginRelease> {
  const envelope = json(text);
  if (
    !record(envelope) ||
    typeof envelope.payload !== 'string' ||
    envelope.payload.length > 65536 ||
    !Array.isArray(envelope.signatures) ||
    envelope.signatures.length > 16
  )
    throw new Error('插件发行信封无效');
  const value = json(envelope.payload);
  const nightly =
    record(value) && typeof value.version === 'string' && isNightlyPlugin(value.version);
  const accepted = nightly ? nightlyKeys : keys;
  let trusted = false;
  for (const signature of envelope.signatures) {
    if (!record(signature) || typeof signature.sig !== 'string') continue;
    const key = accepted.find((key) => key.keyId === signature.keyId);
    if (key && (await verifySignature(key.spki, envelope.payload, signature.sig))) trusted = true;
  }
  if (!trusted) throw new Error('插件发行签名未通过');
  if (
    !record(value) ||
    value.format !== 1 ||
    value.component !== 'foo_ui_webview2' ||
    !isPluginVersion(value.version) ||
    (value.arch !== 'x64' && value.arch !== 'x86') ||
    value.updater !== 1 ||
    value.profileCompatible !== true ||
    !Array.isArray(value.hosts) ||
    !value.hosts.length ||
    value.hosts.length > 64 ||
    !value.hosts.every(
      (value) => typeof value === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(value),
    ) ||
    !Array.isArray(value.previous) ||
    !value.previous.length ||
    value.previous.length > 64 ||
    !value.previous.every(isStableVersion) ||
    !Array.isArray(value.themes) ||
    !value.themes.length ||
    value.themes.length > 64 ||
    !value.themes.every(isStableVersion) ||
    !Array.isArray(value.files) ||
    value.files.length !== PLUGIN_FILES.length
  )
    throw new Error('插件发行内容不兼容');
  const files: PluginFile[] = [];
  for (const name of PLUGIN_FILES) {
    const file = value.files.find((file) => record(file) && file.path === name);
    if (
      !record(file) ||
      typeof file.size !== 'number' ||
      !Number.isSafeInteger(file.size) ||
      file.size < 64 ||
      file.size > 64 * 1024 * 1024 ||
      !isSha256(file.sha256)
    )
      throw new Error('插件文件清单无效');
    files.push({ path: name, size: file.size, sha256: file.sha256 });
  }
  const version = value.version;
  if (!value.previous.every((old) => compareVersions(version, old) === 1))
    throw new Error('普通插件更新不能降级或覆盖同版');
  return {
    format: 1,
    component: 'foo_ui_webview2',
    version,
    arch: value.arch,
    updater: 1,
    profileCompatible: true,
    hosts: value.hosts,
    previous: value.previous,
    themes: value.themes,
    files,
  };
}

/** 组件安装包在 `state/` 里的目录名，同一份发行清单固定用同一个 */
export function pluginPayload(candidate: Pick<PluginCandidate, 'sha256'>): string {
  return `plugin-${candidate.sha256.slice(0, 16)}`;
}

export interface PluginInstalled {
  /** 插件与 foobar2000 同架构，取 `config.getVersionInfo` 的 `is64bit`，不看操作系统位数。 */
  readonly arch: PluginArch;
  /** `config.getVersionInfo` 报告的已加载插件版本。 */
  readonly plugin: string;
  /** 已确认的当前主题版本。 */
  readonly theme: string;
}

/** 两份清单里的组件候选：正式版的清单只取正式版，每日构建的只取每日构建 */
export function pluginCandidates(
  stable: Pick<RootPayload, 'plugins'>,
  nightly: Pick<RootPayload, 'plugins'> | null,
): PluginCandidate[] {
  return [
    ...stable.plugins.filter((item) => !isNightlyPlugin(item.version)),
    ...(nightly?.plugins ?? []).filter((item) => isNightlyPlugin(item.version)),
  ];
}

/**
 * 这一版组件是否该提供给用户：比已装的新，或者渠道是正式版（`stable`）而装着每日构建，这时任何正式版
 * 都可以换回
 */
export function offersPlugin(version: string, installed: string, stable: boolean): boolean {
  return (
    compareVersions(version, installed) === 1 ||
    (stable && isNightlyPlugin(installed) && !isNightlyPlugin(version))
  );
}

/**
 * 根清单候选只带版本与架构，这里只按它们、渠道和失败记录初筛；兼容组合要下载发行清单验签后用
 * `pluginFits` 核对。
 */
export function selectPluginCandidate(
  candidates: readonly PluginCandidate[],
  installed: PluginInstalled,
  failed: readonly string[] = [],
  stable = false,
): PluginCandidate | null {
  let best: PluginCandidate | null = null;
  for (const candidate of candidates) {
    if (candidate.arch !== installed.arch || failed.includes(candidate.sha256)) continue;
    if (!offersPlugin(candidate.version, installed.plugin, stable)) continue;
    if (!best || compareVersions(candidate.version, best.version) === 1) best = candidate;
  }
  return best;
}

const series = (version: string) => version.split('.', 2).join('.');

/**
 * 主题能否更新到这一版组件：在名单里，或者比名单里的版本都新。名单随组件签名，写不进之后发布的
 * 主题，所以更新的主题一律算兼容。要排除某个主题版本，名单里须有比它更高的版本
 *
 * 每日构建从不写进名单：主、次版本相同的正式版在名单里就算兼容。否则名单写上下一个正式版之后，
 * 需要这一版组件才能更新的每日构建，会既装不了组件也装不了主题
 */
export function themeFits(release: Pick<PluginRelease, 'themes'>, theme: string): boolean {
  return (
    release.themes.includes(theme) ||
    release.themes.every((listed) => compareVersions(theme, listed) === 1) ||
    (isNightlyVersion(theme) && release.themes.some((listed) => series(listed) === series(theme)))
  );
}

/**
 * 能否从这一版组件换过来：在名单里，或者是每日构建而名单里有比它更早的正式版。每日构建从不写进名单；
 * 由此既能升到更新的版本，也能换回较低的正式版
 */
export function previousFits(release: Pick<PluginRelease, 'previous'>, installed: string): boolean {
  return (
    release.previous.includes(installed) ||
    (isNightlyPlugin(installed) &&
      release.previous.some((listed) => compareVersions(installed, listed) === 1))
  );
}

/** 宿主 exe 的四段文件版本由后端准备时核对，页面初筛通过不等于可以安装。 */
export function pluginFits(release: PluginRelease, installed: PluginInstalled): boolean {
  return (
    release.arch === installed.arch &&
    previousFits(release, installed.plugin) &&
    themeFits(release, installed.theme)
  );
}
