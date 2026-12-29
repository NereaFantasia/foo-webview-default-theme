import type { Atom } from 'jotai/vanilla';
import { browserStorage, defineLocalPref, ON_OFF, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { definePaneLayout } from '../../track/filter-pane/paneLayout.ts';
import type { TrackFacet } from '../../track/trackFacets.ts';

/**
 * 筛选栏列哪几节，按缺省次序。专辑一节按文件夹归没有专辑艺人的曲目，列表里还可能有不在本地库里的曲目，
 * 宿主的游程键给不出这样的归法，不列
 */
export const PLAYLIST_FACETS = [
  'decade',
  'genre',
  'artist',
] as const satisfies readonly TrackFacet[];
export type PlaylistFacet = (typeof PLAYLIST_FACETS)[number];

const OPEN = defineLocalPref<boolean>({
  key: 'default-theme.playlist-filter-open.v1',
  fallback: false,
  ...ON_OFF,
});
const LAYOUT = definePaneLayout<PlaylistFacet>('playlist', PLAYLIST_FACETS);

/**
 * 播放列表页左侧筛选栏的呈现：宽窗里开没开、各节的次序与折叠。界面偏好，存在本机，各张列表共用
 * 筛选的内容（词、预设、条件）不在这里，那些只在内存与页面快照里
 */
export interface PlaylistFilterPaneService {
  readonly open: Atom<boolean>;
  readonly order: Atom<readonly PlaylistFacet[]>;
  readonly folded: Atom<ReadonlySet<PlaylistFacet>>;
  setOpen(open: boolean): void;
  setOrder(order: readonly PlaylistFacet[]): void;
  toggleFolded(facet: PlaylistFacet): void;
}

export function startPlaylistFilterPane(
  store: Store,
  storage: PrefStorage | null = browserStorage(),
): PlaylistFilterPaneService {
  OPEN.load(store, storage);
  LAYOUT.load(store, storage);
  return {
    open: OPEN.atom,
    order: LAYOUT.order,
    folded: LAYOUT.folded,
    setOpen: (open) => void OPEN.set(store, open, storage),
    setOrder: (order) => LAYOUT.setOrder(store, order, storage),
    toggleFolded: (facet) => LAYOUT.toggle(store, facet, storage),
  };
}
