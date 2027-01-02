import type { ApiFailure } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { LIBRARY_VIEW_PLAYLIST, RADIO_RETURN_PLAYLIST } from '../host/hostPlaylists.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import { playKeepingQueue, type QueueCommandsFace } from '../host/queueCommands.ts';
import type { Store } from '../kit/store.ts';

export { LIBRARY_VIEW_PLAYLIST };

/**
 * 按路径交给专用列表时一次的曲目上限，专辑列表、多选专辑、首页艺人与文件夹的起播共用。宿主没有条数上限，实测
 * 2708 首的路径一次加入约 44 ms、请求约 337 KB，大致随首数线性增长；这个数封住一次请求的体量。按查询起播的
 * 曲目留在宿主持有的列表里，不受这个上限限制
 */
export const PLAY_LIMIT = 10_000;

export interface LibraryViewFace {
  queue: QueueCommandsFace['queue'];
  playlist: Pick<
    typeof fb.playlist,
    'getAll' | 'getTracks' | 'create' | 'clear' | 'playTrack' | 'removeAutoplaylist'
  > &
    Partial<Pick<typeof fb.playlist, 'remove'>>;
  library: Pick<typeof fb.library, 'addToPlaylist'>;
}

export interface LibraryViewEntry {
  readonly index: number;
  /** 按 GUID 寻址：一串操作的途中别的列表增删了，序号会指到别处，GUID 不会 */
  readonly guid: string;
  /** 此刻有几行，追加时新行从这里起 */
  readonly trackCount: number;
}

/** 把一张列表的内容搬进另一张时一页的行数。只读路径、按路径插入，宿主不打开文件与在线地址 */
const COPY_PAGE = 2000;

const busyAtom = atom(false);

/**
 * 专用列表上有一串操作还没跑完。期间再来的操作不执行：两串清空与追加交错会把列表搅乱，
 * 第二次追加读到的起点也是旧的。整页共用一份：凡是动专用列表的都从 `exclusive` 过
 */
export const libraryViewBusyAtom: Atom<boolean> = atom((get) => get(busyAtom));

/** 在专用列表上独占地跑一串操作；正忙时不跑，答 `'busy'` */
export async function exclusive<T>(store: Store, step: () => Promise<T>): Promise<T | 'busy'> {
  if (store.get(busyAtom)) return 'busy';
  store.set(busyAtom, true);
  try {
    return await step();
  } finally {
    store.set(busyAtom, false);
  }
}

/**
 * 找专用列表，没有就建一张；读不到清单或建不成时为 null。每次现读 `getAll`，不用侧边栏那份清单：
 * 列表按序号寻址，用户刚删掉前面一张、事件还没带回新清单的那一刻，旧序号指着的是别的列表，
 * 清空清到用户自己的列表上，代价远大于多读一次。按查询填表（`libraryQueryFill.ts`）半途失败时它会留成自动
 * 列表、被锁着，清空与追加都会被拒：先变回普通列表，变不回来也答 null
 */
export async function ensureLibraryView(
  host: LibraryViewFace,
  current: () => boolean = () => true,
): Promise<LibraryViewEntry | null> {
  if (!current()) return null;
  const all = await settle(() => host.playlist.getAll());
  if (!current() || !all || all.success === false) return null;
  const found = all.playlists.find((playlist) => playlist.name === LIBRARY_VIEW_PLAYLIST);
  if (found) {
    if (found.isAutoplaylist) {
      const plain = await settle(() => host.playlist.removeAutoplaylist(found.guid));
      if (!plain || plain.success === false || plain.source === 'dui') return null;
    }
    return { index: found.index, guid: found.guid, trackCount: found.trackCount };
  }
  const created = await settle(() => host.playlist.create(LIBRARY_VIEW_PLAYLIST));
  if (!created || created.success === false) return null;
  if (!current()) {
    const remove = host.playlist.remove;
    if (remove) await settle(() => remove(created.guid));
    return null;
  }
  return { index: created.index, guid: created.guid, trackCount: 0 };
}

/**
 * 把曲目整份换进专用列表，从第 `index` 首起播。四步串行：找表、清空、加入、起播，任一步失败即停，
 * 不半途起播：清空之后没加进去，这时起播放的是别的东西。宿主解析不出的路径静默跳过，`added` 少于
 * 路径数时第 n 行已是另一首，同样不起播。给了 `expected` 时起播前再核对那一行的 handle。起播保留手动队列，
 * 不切活动列表
 */
export function replaceAndPlay(
  host: LibraryViewFace,
  paths: readonly string[],
  index: number,
  current: () => boolean = () => true,
  expected?: string,
): Promise<boolean> {
  const add = (guid: string) => host.library.addToPlaylist([...paths], guid);
  return replaceWith(host, add, paths.length, index, current, expected);
}

/**
 * 同 `replaceAndPlay`，用于在线地址：按地址插入，宿主不打开它们。`library.addToPlaylist` 会逐首打开，
 * B 站一首约 0.7～0.8 秒
 */
export function replaceAndPlayAddresses(
  host: LibraryViewFace & { playlist: Pick<typeof fb.playlist, 'insertTracks'> },
  paths: readonly string[],
  index: number,
  current: () => boolean = () => true,
): Promise<boolean> {
  const add = async (guid: string) => {
    const inserted = await host.playlist.insertTracks(guid, 0, [...paths]);
    return inserted.success ? { success: true as const, added: inserted.addedCount } : inserted;
  };
  return replaceWith(host, add, paths.length, index, current, undefined);
}

interface PlayingRowFace {
  readonly player: Pick<typeof fb.player, 'getCurrentTrackIndex'>;
  readonly playlist: Pick<typeof fb.playlist, 'getTracks' | 'removeTracks'>;
}

/** 正在播的那一行与它所在的列表；没有在播或它不在列表里时为 null */
async function playingRow(host: Pick<PlayingRowFace, 'player'>) {
  const playing = await settle(() => host.player.getCurrentTrackIndex());
  return playing?.success === true && playing.index !== null && playing.playlistGuid !== null
    ? { row: playing.index, guid: playing.playlistGuid.toLowerCase() }
    : null;
}

/**
 * 删去 `guid` 这张列表里正在播的那一行以外的行，不中断播放。正在播的不在这张列表里时什么都不动，答 null。
 * 删除带着读行数时的内容版本，列表在这之后被别处改动时宿主拒收；正在播的行号在删除前再读一次，
 * 与删除只隔一次往返
 */
async function keepOnlyPlaying(
  host: PlayingRowFace,
  guid: string,
  current: () => boolean,
): Promise<boolean | null> {
  const page = await settle(() => host.playlist.getTracks(guid, 0, 1, undefined, ['path']));
  if (!current() || page?.success !== true || page.contentVersion === undefined) return false;
  const now = await playingRow(host);
  if (!current()) return false;
  if (now?.guid !== guid.toLowerCase()) return null;
  const others = Array.from({ length: page.total }, (_, row) => row).filter(
    (row) => row !== now.row,
  );
  if (others.length === 0) return true;
  const removed = await settle(() => host.playlist.removeTracks(guid, others, page.contentVersion));
  return removed?.success === true;
}

/**
 * 同 `replaceAndPlayAddresses`，但第 `index` 首就是专用列表里正在播的那一行：它接着放，不重新起播，
 * 专用列表其余的行换成 `paths` 里它前后的几首。补入失败的那几首缺着，仍答 true。
 * 正在播的不是专用列表里的一行时什么都不动，答 null
 */
export async function replaceAroundPlaying(
  host: LibraryViewFace & PlayingRowFace & { playlist: Pick<typeof fb.playlist, 'insertTracks'> },
  paths: readonly string[],
  index: number,
  current: () => boolean = () => true,
): Promise<boolean | null> {
  if (paths[index] === undefined) return false;
  const first = await playingRow(host);
  if (!current()) return false;
  if (!first) return null;
  const list = await ensureLibraryView(host, current);
  if (!list || !current()) return false;
  if (first.guid !== list.guid.toLowerCase()) return null;
  const kept = await keepOnlyPlaying(host, list.guid, current);
  if (!kept) return kept;
  const after = paths.slice(index + 1);
  const before = paths.slice(0, index);
  if (after.length) await settle(() => host.playlist.insertTracks(list.guid, 1, after));
  if (before.length) await settle(() => host.playlist.insertTracks(list.guid, 0, before));
  return true;
}

/**
 * 同 `replaceAndPlay`，曲目取自宿主持有的列表（`library.createList`）：按 `indices` 的次序加入，省略时按列表次序
 * 加入整份。`count` 是要加入的首数，列表由调用方释放
 */
export function replaceAndPlayList(
  host: LibraryViewFace & { library: Pick<typeof fb.library, 'addListToPlaylist'> },
  listId: string,
  indices: readonly number[] | undefined,
  count: number,
  index: number,
  current: () => boolean = () => true,
  expected?: string,
): Promise<boolean> {
  const add = (guid: string) =>
    host.library.addListToPlaylist(listId, indices && [...indices], guid);
  return replaceWith(host, add, count, index, current, expected);
}

async function replaceWith(
  host: LibraryViewFace,
  add: (guid: string) => Promise<{ success: true; added: number } | ApiFailure>,
  count: number,
  index: number,
  current: () => boolean,
  expected: string | undefined,
): Promise<boolean> {
  if (index < 0 || index >= count) return false;
  const list = await ensureLibraryView(host, current);
  if (!list || !current()) return false;
  const cleared = await settle(() => host.playlist.clear(list.guid));
  if (!cleared || cleared.success === false || !current()) return false;
  const added = await settle(() => add(list.guid));
  if (!added || added.success === false || added.added !== count) return false;
  return playKeepingQueue(host, list.guid, index, expected, current);
}

/** 换上新的播放序列后会删掉的列表 */
const SPENT_LISTS: readonly string[] = [LIBRARY_VIEW_PLAYLIST, RADIO_RETURN_PLAYLIST];

/**
 * 把一张播放列表整张复制成新的专用列表，从副本的第 `row` 行起播，起播保留手动队列。之后用户再改原列表，不影响正在播的
 * 顺序。复制出来的是没有锁的普通列表，自动播放列表也一样。起播成功后删掉旧的专用列表；失败时删掉副本，旧的不动
 */
export async function playCopyOf(
  host: Pick<LibraryViewFace, 'queue'> & {
    playlist: QueueCommandsFace['playlist'] &
      Pick<typeof fb.playlist, 'duplicate' | 'remove' | 'reorderPlaylists'>;
  },
  guid: string,
  row: number,
  current: () => boolean = () => true,
): Promise<boolean> {
  const all = await settle(() => host.playlist.getAll());
  if (!current() || all?.success !== true) return false;
  const old = all.playlists.find((playlist) => playlist.name === LIBRARY_VIEW_PLAYLIST);
  const copy = await settle(() => host.playlist.duplicate(guid, LIBRARY_VIEW_PLAYLIST));
  if (copy?.success !== true) return false;
  // 曲目还在打开时删掉排在副本前面的列表，宿主会报不出正在播放的行号，所以起播前把要删的几张挪到最后。
  // 没有挪成时照样起播
  const spent = all.playlists
    .filter(({ index, name }) => index < copy.index && SPENT_LISTS.includes(name))
    .map(({ index }) => index);
  if (spent.length > 0) {
    const rest = Array.from({ length: all.playlists.length + 1 }, (_, at) => at);
    const order = [...rest.filter((at) => !spent.includes(at)), ...spent];
    await settle(() => host.playlist.reorderPlaylists(order));
  }
  const played = current() && (await playKeepingQueue(host, copy.guid, row, undefined, current));
  const drop = played ? old?.guid : copy.guid;
  if (drop) await settle(() => host.playlist.remove(drop));
  return played;
}

/** 把 `source` 的第 `from` 行到第 `to` 行（不含）依次插到 `guid` 的第 `at` 行起 */
async function copyRows(
  host: { playlist: Pick<typeof fb.playlist, 'getTracks' | 'insertTracks'> },
  source: string,
  from: number,
  to: number,
  guid: string,
  at: number,
): Promise<boolean> {
  for (let start = from; start < to; start += COPY_PAGE) {
    const count = Math.min(COPY_PAGE, to - start);
    const page = await settle(() =>
      host.playlist.getTracks(source, start, count, undefined, ['path', 'subsong']),
    );
    if (page?.success !== true || page.tracks.length !== count) return false;
    const paths = page.tracks.map(({ path = '', subsong = 0 }) => trackPathOf({ path, subsong }));
    const inserted = await settle(() => host.playlist.insertTracks(guid, at + start - from, paths));
    if (inserted?.success !== true || inserted.addedCount !== count) return false;
  }
  return true;
}

/**
 * 不中断正在播的那一首，把专用列表的其余曲目换成 `source` 这张列表的：它前面是第 `before` 行之前的，
 * 后面是第 `after` 行起的。`current` 在删去其余的行之前核对，答假时什么都不动。
 * 没有换成时答 false：正在播的不在专用列表里时没有动过，中途失败时专用列表缺着没搬完的几页
 */
export async function restoreAroundPlaying(
  host: PlayingRowFace & {
    playlist: Pick<typeof fb.playlist, 'getAll' | 'insertTracks'>;
  },
  source: string,
  before: number,
  after: number,
  current: () => boolean,
): Promise<boolean> {
  const all = await settle(() => host.playlist.getAll());
  if (all?.success !== true) return false;
  const view = all.playlists.find((playlist) => playlist.name === LIBRARY_VIEW_PLAYLIST);
  const total = all.playlists.find((playlist) => playlist.guid === source)?.trackCount;
  if (!view || total === undefined || !(await keepOnlyPlaying(host, view.guid, current)))
    return false;
  // 先换后面的：下一首与预取都从那里取
  return (
    (await copyRows(host, source, after, total, view.guid, 1)) &&
    copyRows(host, source, 0, before, view.guid, 0)
  );
}

/**
 * 追加到专用列表末尾（不清空，正在播它时不打断），答落下的行号；`added` 对不上时行号就不可信，
 * 答 null，调用方整个不入队
 */
export async function appendToLibraryView(
  host: LibraryViewFace,
  paths: readonly string[],
): Promise<{ readonly playlist: number; readonly rows: readonly number[] } | null> {
  if (paths.length === 0) return null;
  const list = await ensureLibraryView(host);
  if (!list) return null;
  const added = await settle(() => host.library.addToPlaylist([...paths], list.index));
  if (!added || added.success === false || added.added !== paths.length) return null;
  return { playlist: list.index, rows: paths.map((_, offset) => list.trackCount + offset) };
}
