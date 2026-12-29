import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import type { UpNextTrack, UpNextView } from './upNextModel.ts';

/** 改「接下来」用到的宿主调用 */
export interface UpNextEditFace {
  playlist: Pick<
    typeof fb.playlist,
    'getTracks' | 'getTracksAt' | 'removeTracks' | 'insertTracks' | 'reorder'
  >;
}

/** 「接下来」只在播放序列（主题起播用的专用列表）里可改；它在别的列表里时那是用户自己的列表，不改 */
export function upNextEditable(view: UpNextView, libraryList: string): boolean {
  return view.list?.name === libraryList && !view.refreshing;
}

/** 要改的一行：在播放序列里的行号与读到时的那一首 */
export interface SequenceRow {
  readonly row: number;
  readonly track: Pick<UpNextTrack, 'handle'>;
}

/** 列表上的行换成要改的行；没有行号的（插播队列那一段的）不算 */
export function sequenceRows(
  rows: readonly { readonly row: number | null; readonly track: Pick<UpNextTrack, 'handle'> }[],
): SequenceRow[] {
  return rows.flatMap((row) => (row.row === null ? [] : [{ row: row.row, track: row.track }]));
}

interface Item {
  readonly path: string;
  readonly subsong: number;
}

/**
 * 播放序列上的一步改动，`version` 是这一步之后的内容版本。撤销、重做前列表还得是这个版本，否则别处改过，这一步作废
 * - `remove`：删掉 `rows` 那几行（升序），`items` 是被删的曲目，撤销时插回原行
 * - `reorder`：`order[i]` 是挪到第 i 行的那一首原来所在的行，撤销时按逆排列挪回
 */
export type SequenceEdit =
  | {
      readonly kind: 'remove';
      readonly guid: string;
      readonly rows: readonly number[];
      readonly items: readonly Item[];
      readonly version: string;
    }
  | {
      readonly kind: 'reorder';
      readonly guid: string;
      readonly order: readonly number[];
      readonly version: string;
    };

/** 撤销、重做的结果：改好了答新的一步，列表在别处改过答 `stale`，调用失败为 null */
export type Travel = SequenceEdit | 'stale' | null;

const STALE = 'STALE_TARGET';
const FIELDS = ['path', 'subsong', 'handle'];
/** 整段读回时一页的行数 */
const PAGE = 2000;

/**
 * 现读这几行，核对仍是读到时的那几首；答升序的行、曲目与列表的内容版本和总行数。行已不是那一首（列表变了、
 * 界面上的行过期）时答 null
 */
async function verify(host: UpNextEditFace, guid: string, targets: readonly SequenceRow[]) {
  const sorted = [...targets].sort((a, b) => a.row - b.row);
  const rows = sorted.map((target) => target.row);
  const read = await settle(() => host.playlist.getTracksAt(guid, rows, undefined, FIELDS));
  if (read?.success !== true || read.contentVersion === undefined) return null;
  if (read.tracks.length !== sorted.length) return null;
  const items: Item[] = [];
  for (const [at, track] of read.tracks.entries()) {
    if (track.handle !== sorted[at]?.track.handle) return null;
    items.push({ path: track.path ?? '', subsong: track.subsong ?? 0 });
  }
  return { rows, items, version: read.contentVersion, total: read.total };
}

async function reorder(
  host: UpNextEditFace,
  guid: string,
  order: readonly number[],
  version: string,
): Promise<Travel> {
  const done = await settle(() => host.playlist.reorder(guid, [...order], version));
  if (done?.success === true) return { kind: 'reorder', guid, order, version: done.contentVersion };
  return done?.success === false && done.code === STALE ? 'stale' : null;
}

async function drop(
  host: UpNextEditFace,
  guid: string,
  found: { readonly rows: number[]; readonly items: readonly Item[]; readonly version: string },
): Promise<SequenceEdit | null> {
  const { rows, items, version } = found;
  const done = await settle(() => host.playlist.removeTracks(guid, rows, version));
  if (done?.success !== true) return null;
  return { kind: 'remove', guid, rows, items, version: done.contentVersion };
}

/** 删掉这几行；答这一步，核对不上或调用失败为 null */
export async function removeRows(
  host: UpNextEditFace,
  guid: string,
  targets: readonly SequenceRow[],
): Promise<SequenceEdit | null> {
  const found = await verify(host, guid, targets);
  return found && drop(host, guid, found);
}

/**
 * 删掉第 `from` 行起的全部曲目，`keep` 那一行除外。答这一步；总行数已不是 `total`、读取途中列表变了，
 * 或调用失败为 null
 */
export async function clearRows(
  host: UpNextEditFace,
  guid: string,
  {
    from,
    total,
    keep,
  }: { readonly from: number; readonly total: number; readonly keep: number | null },
): Promise<SequenceEdit | null> {
  const rows: number[] = [];
  const items: Item[] = [];
  let version: string | undefined;
  for (let start = from; start < total; start += PAGE) {
    const page = await settle(() => host.playlist.getTracks(guid, start, PAGE, undefined, FIELDS));
    if (page?.success !== true || page.contentVersion === undefined) return null;
    if (page.total !== total || (version !== undefined && page.contentVersion !== version))
      return null;
    version = page.contentVersion;
    for (const [at, { path = '', subsong = 0 }] of page.tracks.entries()) {
      if (start + at === keep) continue;
      rows.push(start + at);
      items.push({ path, subsong });
    }
  }
  return version === undefined || rows.length === 0
    ? null
    : drop(host, guid, { rows, items, version });
}

/**
 * 把这几行按原来的先后挪成一块，放到 `before` 那一行前面；`before` 为 null 放到末尾。`before` 自己也在挪的几行里时
 * 落到它后面第一行不挪的前面。答这一步；没挪动答 true，核对不上或调用失败为 null
 */
export async function moveRows(
  host: UpNextEditFace,
  guid: string,
  targets: readonly SequenceRow[],
  before: number | null,
): Promise<SequenceEdit | true | null> {
  const found = await verify(host, guid, targets);
  if (!found) return null;
  const moving = new Set(found.rows);
  const rest = Array.from({ length: found.total }, (_, row) => row).filter(
    (row) => !moving.has(row),
  );
  const landing = before === null ? undefined : rest.find((row) => row >= before);
  const at = landing === undefined ? rest.length : rest.indexOf(landing);
  const order = [...rest.slice(0, at), ...found.rows, ...rest.slice(at)];
  if (order.every((row, index) => row === index)) return true;
  const done = await reorder(host, guid, order, found.version);
  return done === 'stale' ? null : done;
}

/**
 * 这几行各往前（-1）或往后（1）挪一位，挨着的一起走；往前不越过 `floor`（「接下来」的第一行），往后不越过末尾。
 * 答这一步；没挪动答 true，核对不上或调用失败为 null
 */
export async function shiftRows(
  host: UpNextEditFace,
  guid: string,
  targets: readonly SequenceRow[],
  delta: -1 | 1,
  floor: number,
): Promise<SequenceEdit | true | null> {
  const found = await verify(host, guid, targets);
  if (!found) return null;
  const moving = new Set(found.rows);
  const order = Array.from({ length: found.total }, (_, row) => row);
  const swap = (from: number, to: number) => {
    const [left, right] = [order[from], order[to]];
    if (left !== undefined && right !== undefined) [order[from], order[to]] = [right, left];
  };
  if (delta < 0) {
    for (let at = floor + 1; at < order.length; at++) {
      const here = order[at];
      const prior = order[at - 1];
      if (here !== undefined && prior !== undefined && moving.has(here) && !moving.has(prior))
        swap(at, at - 1);
    }
  } else {
    for (let at = order.length - 2; at >= floor; at--) {
      const here = order[at];
      const after = order[at + 1];
      if (here !== undefined && after !== undefined && moving.has(here) && !moving.has(after))
        swap(at, at + 1);
    }
  }
  if (order.every((row, index) => row === index)) return true;
  const done = await reorder(host, guid, order, found.version);
  return done === 'stale' ? null : done;
}

/** 插回删掉的几行：行号连着的一段一次插，按行号升序插，每一段插在改动后的行号上 */
async function restore(
  host: UpNextEditFace,
  edit: Extract<SequenceEdit, { kind: 'remove' }>,
): Promise<Travel> {
  let version = edit.version;
  for (let start = 0; start < edit.rows.length;) {
    let end = start + 1;
    while (end < edit.rows.length && edit.rows[end] === (edit.rows[end - 1] ?? 0) + 1) end++;
    const row = edit.rows[start] ?? 0;
    const items = edit.items.slice(start, end).map((item) => ({ ...item }));
    const done = await settle(() => host.playlist.insertTracks(edit.guid, row, items, version));
    if (done?.success !== true)
      return start === 0 && done?.success === false && done.code === STALE ? 'stale' : null;
    version = done.contentVersion;
    start = end;
  }
  return { ...edit, version };
}

/** 撤销这一步；答的那一步用来重做 */
export async function undoEdit(host: UpNextEditFace, edit: SequenceEdit): Promise<Travel> {
  if (edit.kind === 'remove') return restore(host, edit);
  const inverse: number[] = [];
  edit.order.forEach((from, to) => {
    inverse[from] = to;
  });
  const done = await reorder(host, edit.guid, inverse, edit.version);
  return done === 'stale' || done === null ? done : { ...edit, version: done.version };
}

/** 重做这一步；答的那一步用来再撤销 */
export async function redoEdit(host: UpNextEditFace, edit: SequenceEdit): Promise<Travel> {
  if (edit.kind === 'reorder') return reorder(host, edit.guid, edit.order, edit.version);
  const done = await settle(() =>
    host.playlist.removeTracks(edit.guid, [...edit.rows], edit.version),
  );
  if (done?.success === true) return { ...edit, version: done.contentVersion };
  return done?.success === false && done.code === STALE ? 'stale' : null;
}
