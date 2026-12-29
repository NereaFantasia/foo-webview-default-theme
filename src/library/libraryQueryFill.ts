import { settle } from '../host/hostCall.ts';
import {
  activateAutoplaylist,
  createPlaylist,
  type AutoplaylistFace,
} from '../host/hostPlaylists.ts';
import {
  positionsOf,
  readListHandles,
  withLibraryList,
  type HostList,
  type LibraryListsFace,
} from '../host/libraryLists.ts';
import { PLAY_LIMIT, replaceAndPlayList, type LibraryViewFace } from '../playback/libraryView.ts';
import { ALL_QUERY } from '../track/trackQuery.ts';
import type { LibraryMirrorSource } from './mirror/mirrorSource.ts';

// 歌曲、流派与整库随机的起播和发送：按页面同一份查询在宿主建列表，把表格次序换算成列表里的位置交给专用列表或
// 新列表，路径不经过页面。不走「转成自动列表再变回普通列表」：宿主转换后要过几百毫秒才把列表填满，立刻解除时
// 列表还是空的

export interface QueryFillFace extends LibraryViewFace {
  library: LibraryViewFace['library'] & LibraryListsFace['library'];
  playlist: LibraryViewFace['playlist'] & AutoplaylistFace['playlist'];
}

export interface QueryFill {
  /** fb2k 查询；整个媒体库是 `ALL` */
  readonly query: string;
  /** Title Formatting 排序串，只有升序；空串是库序 */
  readonly sort: string;
  /** 表格按降序显示：整份反过来，第 n 行才对得上 */
  readonly descending: boolean;
  /**
   * 表格的次序不是「宿主升序整份反过来」时给出：把宿主升序结果的 handle 排成表格的次序，优先于 `descending`
   * 拿不准某个 handle 时原样返回，不猜
   */
  readonly arrange?: (handles: readonly string[]) => readonly string[];
}

/** 从哪一首起播：表格里点中的那一行与它的 handle，或者打乱之后从第一首起 */
export type QueryPlayStart = { readonly row: number; readonly handle: string } | 'shuffle';

/** 镜像能给次序的那一类请求（无过滤、排序列镜像认得）；给得出时与页面表格的次序同源 */
export type QueryFillMirror = Pick<LibraryMirrorSource, 'order'>;

/** 表格第 n 行在列表里的位置，省略时与列表次序相同；为换算读回过 handle 时一并给出表格次序的 handle */
interface TableOrder {
  readonly indices: readonly number[] | undefined;
  readonly handles: readonly string[] | null;
}

const positions = (total: number) => Array.from({ length: total }, (_, at) => at);

/**
 * 表格次序换算成列表里的位置。镜像的次序与 `arrange` 都按 handle 排，要先读回整份列表的 handle。镜像里有一首在
 * 列表里找不到（库刚变过）时为 null；`arrange` 换不全时用列表次序
 */
async function tableOrder(
  host: QueryFillFace,
  list: HostList,
  fill: QueryFill,
  mirrored: readonly string[] | null,
  current: () => boolean,
): Promise<TableOrder | null> {
  if (!mirrored && !fill.arrange) {
    return {
      indices: fill.descending ? positions(list.total).reverse() : undefined,
      handles: null,
    };
  }
  const listed = await readListHandles(host, list, current);
  if (!listed) return null;
  if (mirrored) {
    const handles = fill.descending ? [...mirrored].reverse() : mirrored;
    const indices = positionsOf(listed, handles);
    return indices && { indices, handles };
  }
  const handles = fill.arrange?.(listed) ?? listed;
  const indices = positionsOf(listed, handles);
  return indices?.length === listed.length
    ? { indices, handles }
    : { indices: undefined, handles: listed };
}

/**
 * 按页面的查询建表、换算表格次序后交给 `run`。无过滤的整库请求先问镜像要次序，镜像读不到再按宿主排序；次序
 * 取自镜像时宿主只建库序的列表，不排序
 */
async function withTableOrder(
  host: QueryFillFace,
  fill: QueryFill,
  current: () => boolean,
  mirror: QueryFillMirror | undefined,
  run: (list: HostList, order: TableOrder) => Promise<boolean>,
): Promise<boolean> {
  const mirrored = mirror && fill.query === ALL_QUERY ? await mirror.order(fill.sort, false) : null;
  if (!current()) return false;
  const done = await withLibraryList(host, fill.query, mirrored ? '' : fill.sort, async (list) => {
    if (list.total === 0) return false;
    const order = await tableOrder(host, list, fill, mirrored?.handles ?? null, current);
    return !!order && current() && run(list, order);
  });
  return done === true;
}

/** 点中的那一行在表格次序里的序号：先核对列表里对应的那一行，对不上读整份按 handle 找；找不到为 -1 */
async function startRow(
  host: QueryFillFace,
  list: HostList,
  order: TableOrder,
  start: { readonly row: number; readonly handle: string },
  current: () => boolean,
): Promise<number> {
  if (order.handles) {
    return order.handles[start.row] === start.handle
      ? start.row
      : order.handles.indexOf(start.handle);
  }
  const position = order.indices
    ? order.indices[start.row]
    : start.row >= 0 && start.row < list.total
      ? start.row
      : undefined;
  if (position !== undefined) {
    const page = await settle(() =>
      host.library.getListTracks(list.listId, { offset: position, limit: 1, fields: ['handle'] }),
    );
    if (!current()) return -1;
    if (page?.success === true && page.tracks[0]?.handle === start.handle) return start.row;
  }
  const at = (await readListHandles(host, list, current))?.indexOf(start.handle) ?? -1;
  return at < 0 || !order.indices ? at : order.indices.indexOf(at);
}

/** 打乱之后取前 `take` 首（Fisher–Yates，只换到要用的那一截） */
export function shuffledSample<T>(items: readonly T[], take = PLAY_LIMIT): T[] {
  const pool = [...items];
  const count = Math.min(take, pool.length);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j] as T, pool[i] as T];
  }
  return pool.slice(0, count);
}

/**
 * 按查询起播：曲目整份换进专用列表，从点中的那一首起播；或打乱之后从第一首起（打乱的是这一份，全局的播放顺序
 * 不动）。起播保留手动队列，不切活动列表。点中的那一首在新的结果里找不到（库刚变过）时不播：播错一首比不播更糟
 */
export async function playByQuery(
  host: QueryFillFace,
  fill: QueryFill,
  start: QueryPlayStart,
  current: () => boolean = () => true,
  mirror?: QueryFillMirror,
): Promise<boolean> {
  if (!current()) return false;
  if (start === 'shuffle') {
    // 打乱时次序无关：不问镜像，宿主也不排序
    const played = await withLibraryList(host, fill.query, '', ({ listId, total }) =>
      replaceAndPlayList(host, listId, shuffledSample(positions(total), total), total, 0, current),
    );
    return played === true;
  }
  return withTableOrder(host, fill, current, mirror, async (list, order) => {
    const at = await startRow(host, list, order, start, current);
    const count = order.indices?.length ?? list.total;
    return (
      at >= 0 &&
      replaceAndPlayList(host, list.listId, order.indices, count, at, current, start.handle)
    );
  });
}

/** 新建一张列表，按查询把整份曲目加进去，顺序同表格；不设上限：发送不是起播，截掉会丢曲目 */
export async function sendQueryToNew(
  host: QueryFillFace,
  name: string,
  fill: QueryFill,
  current: () => boolean = () => true,
  mirror?: QueryFillMirror,
): Promise<boolean> {
  if (!current()) return false;
  const sent = await withTableOrder(host, fill, current, mirror, async (list, order) => {
    const created = await createPlaylist(host, name);
    if (!created || created.success === false) return false;
    const indices = order.indices && [...order.indices];
    const added =
      current() &&
      (await settle(() => host.library.addListToPlaylist(list.listId, indices, created.guid)));
    const remove = host.playlist.remove;
    if (!current() && remove) await settle(() => remove(created.guid));
    return !!added && added.success !== false && added.added === (indices?.length ?? list.total);
  });
  return current() && sent;
}

/**
 * 按查询取一张自动播放列表并切为活动列表，已有同样的就用那一张（见 `activateAutoplaylist`）。自动列表只能按升序排，
 * `descending` 不管；`keepSorted` 缺省不锁定排序，用户可以自己重排
 */
export async function createQueryAutoplaylist(
  host: QueryFillFace,
  name: string,
  fill: Pick<QueryFill, 'query' | 'sort'> & { readonly keepSorted?: boolean },
  current: () => boolean = () => true,
): Promise<boolean> {
  return (await activateAutoplaylist(host, name, fill, current)) !== null;
}
