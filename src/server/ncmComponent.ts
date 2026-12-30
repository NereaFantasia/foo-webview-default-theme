export const NCM_INSTALL_FAILURES = ['download', 'verify', 'write', 'load'] as const;
export type NcmInstallFailure = (typeof NCM_INSTALL_FAILURES)[number];

const PHASES = ['missing', 'downloading', 'installing', 'installed'] as const;

/** 页面交给后端的签名清单，后端取其中的模块目录 */
export interface ModuleRoots {
  /** 正式版清单的原文 */
  readonly root: string;
  /** 每日构建清单的原文；渠道是正式版时为 null，这次没取到时省略 */
  readonly nightly?: string | null;
}

/** 这个后端登记的、可下载的网易云组件 */
export interface NcmComponentPackage {
  /** 组件里 NCM API Enhanced 的版本 */
  readonly version: string;
  /** 下载的字节数 */
  readonly size: number;
  /** 装好后占用的字节数 */
  readonly unpackedSize: number;
  /** 组件里各个包声明的许可，去重后排序 */
  readonly licenses: readonly string[];
}

export interface NcmComponentState {
  /** 后端没有登记可下载的组件时为 null，这时只能用已经装在组件目录里的那份 */
  readonly package: NcmComponentPackage | null;
  readonly phase: (typeof PHASES)[number];
  /** 本次已下载的字节；下载开始前为 0 */
  readonly received: number;
  /**
   * 上一次安装失败的原因，再次开始安装时清空。download 是取不到附件，verify 是大小、哈希或包的结构
   * 与描述不符，write 是写不进组件目录，load 是装好后加载不了。`phase` 是 `missing` 时没有旧版本可用，
   * 是 `installed` 时仍在用旧版本
   */
  readonly failure: NcmInstallFailure | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bytes(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readPackage(value: unknown): NcmComponentPackage | null {
  if (
    !record(value) ||
    typeof value.version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(value.version) ||
    !bytes(value.size) ||
    !bytes(value.unpackedSize) ||
    !Array.isArray(value.licenses) ||
    value.licenses.length > 100
  )
    return null;
  const licenses = value.licenses.filter(
    (item): item is string => typeof item === 'string' && /^\S.{0,126}$/.test(item),
  );
  if (licenses.length !== value.licenses.length) return null;
  return {
    version: value.version,
    size: value.size,
    unpackedSize: value.unpackedSize,
    licenses,
  };
}

export function readNcmComponentState(value: unknown): NcmComponentState | null {
  if (!record(value)) return null;
  const phase = PHASES.find((item) => item === value.phase);
  const failure =
    value.failure === null ? null : NCM_INSTALL_FAILURES.find((item) => item === value.failure);
  const component = value.package === null ? null : readPackage(value.package);
  if (
    !phase ||
    failure === undefined ||
    (value.package !== null && !component) ||
    !bytes(value.received) ||
    value.received > (component?.size ?? 0)
  )
    return null;
  return { package: component, phase, received: value.received, failure };
}

/** `/music/components` 的一项：后端登记了描述或开发时直接加载的一个来源包，`name` 是包名 */
export interface MusicComponentEntry extends NcmComponentState {
  readonly name: string;
  /** 正在用的版本；没装或开发时直接加载时为 null */
  readonly installed: string | null;
  /**
   * 比正在用的更新的版本：`missing` 是可以更新，`installed` 是已下载、下次启动后端时换上。
   * 没有更新的版本时为 null
   */
  readonly update: NcmComponentState | null;
  /** `update` 是换回正式版：渠道已换回正式版，正在用的还是每日构建，版本号比它高 */
  readonly revert?: true;
}

export function readMusicComponents(value: unknown): MusicComponentEntry[] | null {
  if (!Array.isArray(value)) return null;
  const entries: MusicComponentEntry[] = [];
  for (const item of value) {
    const state = readNcmComponentState(item);
    const name: unknown = record(item) ? item.name : null;
    if (!record(item) || !state || typeof name !== 'string' || !/^[a-z]{2,16}$/.test(name))
      return null;
    const installed = item.installed ?? null;
    const update = item.update == null ? null : readNcmComponentState(item.update);
    if (!(installed === null || typeof installed === 'string') || (item.update && !update))
      return null;
    entries.push({
      name,
      ...state,
      installed,
      update,
      ...(item.revert === true && { revert: true }),
    });
  }
  return entries;
}

/** 列表里这个包的状态；后端没有登记这个包时答没装、也不能下载 */
export function componentOf(
  list: readonly MusicComponentEntry[],
  name: string,
): Omit<MusicComponentEntry, 'name'> {
  return (
    list.find((entry) => entry.name === name) ?? {
      package: null,
      phase: 'missing',
      received: 0,
      failure: null,
      installed: null,
      update: null,
    }
  );
}
