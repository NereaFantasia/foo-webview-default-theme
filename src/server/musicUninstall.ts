/**
 * 卸载一个来源包：停掉它、删掉组件目录与它的登录信息、缓存。`component` 是包名。
 * `favorites` 同时删除它所提供平台的收藏；`sources` 同时删除 lxserver 导入的音源，卸载其他包时不起作用
 */
export interface MusicUninstallRequest {
  readonly component: string;
  readonly favorites: boolean;
  readonly sources: boolean;
}

/** 后端卸载的几步：停止组件、删组件与状态文件、删收藏、删导入的音源 */
export const MUSIC_UNINSTALL_STEPS = ['stop', 'files', 'favorites', 'sources'] as const;
export type MusicUninstallStep = (typeof MUSIC_UNINSTALL_STEPS)[number];

/**
 * 卸载的结果。`failed` 是停在哪一步，null 是全部做完；停下之前已删的不恢复。
 * `restart` 为真时组件的代码在后端进程里加载过，后端答完就退出，页面另起一个才释放内存
 */
export interface MusicUninstallResult {
  readonly failed: MusicUninstallStep | null;
  readonly restart: boolean;
}

export function readMusicUninstallResult(value: unknown): MusicUninstallResult | null {
  if (typeof value !== 'object' || value === null) return null;
  const failed: unknown = Reflect.get(value, 'failed');
  const restart: unknown = Reflect.get(value, 'restart');
  const step = MUSIC_UNINSTALL_STEPS.find((item) => item === failed);
  if (typeof restart !== 'boolean' || (failed !== null && !step)) return null;
  return { failed: step ?? null, restart };
}
