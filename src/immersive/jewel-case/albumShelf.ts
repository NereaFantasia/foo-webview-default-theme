import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { Album, AlbumKey, TrackAlbumFields } from '../../host/libraryContract.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { ShelfSort } from './arrangement.ts';

/** 专辑状态的清单 */
export interface ShelfAlbums {
  /** `idle` 表示尚未连接宿主。`failed` 表示最近一次读取失败，此时 `albums` 为上一次读取的清单 */
  readonly status: 'idle' | 'loading' | 'ready' | 'failed';
  /** 媒体库是否启用，未启用时清单为空 */
  readonly enabled: boolean;
  /** 专辑清单，已按 `sort` 排列 */
  readonly albums: readonly Album[];
  /** 实际采用的排序字段。所选字段依赖播放统计而统计不可用时，改为专辑艺人 */
  readonly sort: ShelfSort;
  /** 各专辑所在分节的标签（见 `sectionLabelOf`），与 `albums` 一一对应 */
  readonly sections: readonly string[];
}

/** Coverflow 所需的媒体库数据与操作，除 `albumOf` 与 `readAlbum` 外只用于专辑状态。数据由媒体库的服务维护，在装配时传入，沉浸视图不另行读取宿主 */
export interface AlbumShelfSource {
  readonly albums: Atom<ShelfAlbums>;
  /** 当前曲目所在专辑的键，暂停时保留。停止播放或曲目不属于任何专辑时为 null */
  readonly playing: Atom<AlbumKey | null>;
  /** 整库曲目，按专辑键分组，组内按碟号、曲号排列。读取完成之前为空表 */
  readonly tracks: Atom<ReadonlyMap<AlbumKey, readonly LibraryTrack[]>>;
  /** 登记对整库曲目的需求，返回撤销登记的函数。没有登记时不读取整库曲目 */
  wantTracks(): () => void;
  /** 查找曲目所在的专辑，不受搜索词影响。曲目没有所属的专辑或专辑清单尚未读取时返回 null */
  readonly albumOf: Atom<(track: TrackAlbumFields) => Album | null>;
  /** 读取一张专辑的曲目，按碟号、曲号排列，不读取整库曲目。读取失败时 reject */
  readAlbum(album: Album): Promise<readonly LibraryTrack[]>;
  /** 从第 `index` 首开始播放专辑 */
  play(album: Album, index?: number): Promise<boolean>;
  /** 设置专辑菜单的作用对象，并读取曲目、「发送到」的目标与命令树。应在打开菜单之前调用，菜单组件见 `page/shelfMenus.ts` */
  prepareMenu(album: Album): void;
  /** 设置曲目菜单的作用对象，菜单中的「播放」改为调用 `play`。应在打开菜单之前调用 */
  prepareTrackMenu(track: LibraryTrack, play: () => void): void;
  /** 是否已安装 foo_playcount。尚未检测或检测失败时为 null */
  readonly statsAvailable: Atom<boolean | null>;
  /**
   * 按需读取播放统计。尚未检测 foo_playcount 时先检测，当前排序依赖统计且整库曲目已读取时再读取统计。
   * 同一份曲目只读取一次
   */
  syncStats(): void;
}

/** 专辑状态的搜索词，已经过去抖。空串表示不筛选，离开专辑状态时清空 */
export const shelfQueryAtom: PrimitiveAtom<string> = atom('');

/** 专辑状态的搜索框是否展开 */
export const shelfSearchOpenAtom: PrimitiveAtom<boolean> = atom(false);

export const albumShelfKey = serviceKey<AlbumShelfSource>('albumShelf');
