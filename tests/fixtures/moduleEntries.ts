import type { MusicComponentEntry, NcmComponentState } from '../../src/server/ncmComponent.ts';

/** 一个模块的状态，装好时正在用的就是可下载的那一版 */
export function moduleEntry(name: string, state: NcmComponentState): MusicComponentEntry {
  const installed = state.phase === 'installed' ? (state.package?.version ?? null) : null;
  return { name, ...state, installed, update: null };
}

/** 版本 0.1.0 的来源包，装好或可以下载 */
export function packagedModule(name: string, installed: boolean): MusicComponentEntry {
  return moduleEntry(name, {
    package: { version: '0.1.0', size: 4_200_000, unpackedSize: 9_800_000, licenses: ['MIT'] },
    phase: installed ? 'installed' : 'missing',
    received: 0,
    failure: null,
  });
}

/**
 * 给装好的模块配一个新版本 4.42.0：`available` 时可以更新，`load` 时已下载却加载不了，其余情况没有新版本。
 * `install` 之后都变成已下载、等重启
 */
export function createModuleUpdate(kind: string | null) {
  let downloaded = false;
  return {
    install: () => void (downloaded = true),
    of(entry: MusicComponentEntry): MusicComponentEntry {
      if (!kind || !entry.package || entry.phase !== 'installed') return entry;
      const broken = kind === 'load' && !downloaded;
      const update: NcmComponentState = {
        package: { ...entry.package, version: '4.42.0' },
        phase: downloaded || broken ? 'installed' : 'missing',
        received: 0,
        failure: broken ? 'load' : null,
      };
      return { ...entry, update };
    },
  };
}
