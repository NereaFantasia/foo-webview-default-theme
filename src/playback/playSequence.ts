import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import { settle } from '../host/hostCall.ts';
import {
  addFiles,
  LIBRARY_VIEW_PLAYLIST,
  type AddedFiles,
  type AddFilesFailure,
  type InsertSpot,
} from '../host/hostPlaylists.ts';
import { enqueuePaths, serializeQueue, type EnqueuePlace } from '../host/queueCommands.ts';
import type { Store } from '../kit/store.ts';
import { adoptAutoplay, autoplayKeysAtom, setAutoplayKeys, tailLength } from './autoplayTail.ts';
import { exclusive } from './libraryView.ts';
import { undoEdit, type UpNextEditFace } from './queue/upNextEdits.ts';
import { playbackOrderAtom } from './playback.ts';
import { trackKeyOf } from './playbackContract.ts';
import type { OrderName } from './playbackOrder.ts';
import { resumePointAtom, rowOfPoint } from './resumePoint.ts';

/**
 * 播放序列：起播时换进专用列表 `[Library View]` 的那一份曲目。「下一首播放」「加入队列」改写它，不写 foobar2000
 * 的插播队列，改动播过也留着、重启后仍在
 */
export interface PlaySequenceFace {
  queue: Pick<typeof fb.queue, 'insertNext' | 'getCount'>;
  playlist: Pick<
    typeof fb.playlist,
    | 'getAll'
    | 'getPlaying'
    | 'getTracks'
    | 'getMatchingRows'
    | 'getTracksAt'
    | 'insertTracks'
    | 'removeTracks'
  >;
  player: Pick<typeof fb.player, 'getState' | 'getCurrentTrack' | 'getCurrentTrackIndex'>;
}

const SHUFFLED: ReadonlySet<OrderName> = new Set([
  'random',
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
]);

/** 随机类顺序下「下一首播放」不可用：核心不按序列顺序取下一首，排在紧后面也不一定下一首就播 */
export const playNextBlockedAtom: Atom<boolean> = atom((get) => {
  const order = get(playbackOrderAtom);
  return order !== null && SHUFFLED.has(order);
});

/**
 * 用查询找行时一次最多并列的首数。宿主逐行求值，每多并列一首就多比一遍：十万首的列表并列 64 首约要 1 秒。
 * 超过时整张分页读回来在这边比，十万首约 0.4 秒
 */
const QUERY_LIMIT = 16;
/** 整张读回时一页的行数 */
const PAGE = 2000;
const FIELDS = ['path', 'subsong', 'handle'];

const SUBSONG = /\|subsong:(\d+)$/i;

interface TrackRef {
  readonly path: string;
  readonly subsong: number;
}

function refOf(handle: string): TrackRef {
  const match = SUBSONG.exec(handle);
  return match
    ? { path: handle.slice(0, match.index), subsong: Number(match[1]) }
    : { path: handle, subsong: 0 };
}

const keyOf = (ref: TrackRef) => `${ref.subsong}|${ref.path}`;

/**
 * 按路径与子曲目号找行。传进来的可能是原样路径（`%_path_raw%`，如 `file-relative://`），也可能是曲目句柄里的绝对路径
 * （`%path%`），两样都比。查询语句里写不了含 `"` 的值，这类路径取不含 `"` 的最长一段粗查；`?`、`*` 可能被当作通配
 * 多匹配。所以查到的行都要再读回来核对
 */
function clauseOf(ref: TrackRef): string {
  const value = ref.path.includes('"')
    ? `HAS "${ref.path.split('"').reduce((a, b) => (b.length > a.length ? b : a))}"`
    : `IS "${ref.path}"`;
  return `((%_path_raw% ${value} OR %path% ${value}) AND %subsong% IS ${ref.subsong})`;
}

interface SpotFace {
  playlist: Pick<typeof fb.playlist, 'getAll' | 'getPlaying' | 'getTracks'>;
  player: PlaySequenceFace['player'];
}

/** 序列里此刻的锚点：在播的那一行。停止时，或在播的是序列外的曲目时，是最后放过的那一行 */
interface Spot {
  readonly guid: string;
  readonly row: number;
  readonly total: number;
  /** 在播的是序列外的曲目时，它的曲目键（`trackKeyOf`）；否则为 null */
  readonly beside: ReadonlySet<string> | null;
}

/**
 * 宿主只在列表里的一行正在播放时报得出行号。停止时，以及换过音质、从播放历史重播、放 MV 这类按路径起播的曲目
 * 在播时，按 `resumePointAtom` 记下的那一首找回锚点。在播的放完后，宿主从锚点的下一行接着放，序列增删、重排后
 * 也一样
 *
 * 在播的列表不是播放序列，或找不到锚点时为 null，原因记进运行日志
 */
async function spotOf(store: Store, host: SpotFace): Promise<Spot | null> {
  const lost = (reason: 'unread' | 'other-list' | 'no-row') => {
    log.info('media', 'queue.fallback', { reason });
    return null;
  };
  const state = await settle(() => host.player.getState());
  const where = await settle(() => host.player.getCurrentTrackIndex());
  const all = await settle(() => host.playlist.getAll());
  if (state?.success !== true || where?.success !== true || all?.success !== true)
    return lost('unread');
  let guid = where.playlistGuid;
  if (guid === null) {
    const playing = await settle(() => host.playlist.getPlaying());
    if (playing?.success !== true) return lost('unread');
    guid = playing.guid ?? null;
  }
  const list = all.playlists.find((item) => item.guid === guid);
  if (list?.name !== LIBRARY_VIEW_PLAYLIST) return lost('other-list');
  const spot = { guid: list.guid, total: list.trackCount };
  if (where.index !== null) return { ...spot, row: where.index, beside: null };

  const point = store.get(resumePointAtom);
  const last = point?.guid === list.guid ? await rowOfPoint(host, point) : null;
  if (!last) return lost('no-row');
  if (state.state === 'stopped') return { ...spot, row: last.row, beside: null };
  const current = await settle(() => host.player.getCurrentTrack());
  if (current?.success !== true || !current.track) return lost('unread');
  const { track } = current;
  return {
    ...spot,
    row: last.row,
    beside: new Set([trackKeyOf(track), trackKeyOf(refOf(track.handle))]),
  };
}

interface RowRead {
  readonly index?: number;
  readonly path?: string;
  readonly subsong?: number;
  readonly handle?: string;
}

/** 可能是要找的那些行与它们所在的内容版本：首数少时按查询找，多时整张读回；答 null 时读失败或途中列表变了 */
async function candidatesOf(
  host: Pick<PlaySequenceFace, 'playlist'>,
  guid: string,
  refs: readonly TrackRef[],
  also: number,
): Promise<{ tracks: readonly RowRead[]; version: string } | null> {
  if (refs.length > QUERY_LIMIT) {
    const tracks: RowRead[] = [];
    let version: string | undefined;
    for (let start = 0; ; start += PAGE) {
      const page = await settle(() =>
        host.playlist.getTracks(guid, start, PAGE, undefined, FIELDS),
      );
      if (page?.success !== true || page.contentVersion === undefined) return null;
      if (version !== undefined && page.contentVersion !== version) return null;
      version = page.contentVersion;
      tracks.push(...page.tracks);
      if (start + PAGE >= page.total) return { tracks, version };
    }
  }
  const query = refs.map(clauseOf).join(' OR ');
  const found = await settle(() => host.playlist.getMatchingRows(query, guid));
  if (found?.success !== true) return null;
  const rows = new Set([...(also >= 0 ? [also] : []), ...found.items]);
  const read = await settle(() => host.playlist.getTracksAt(guid, [...rows], undefined, FIELDS));
  return read?.success === true ? { tracks: read.tracks, version: found.contentVersion } : null;
}

/**
 * 每首在序列里出现的行（核对过完整路径），升序；一行按原样路径与句柄各记一次。`at` 是 `also` 那一行的两个键。
 * 答 null 时读失败或途中列表变了
 */
async function rowsOf(
  host: Pick<PlaySequenceFace, 'playlist'>,
  guid: string,
  refs: readonly TrackRef[],
  also = -1,
): Promise<{ rows: Map<string, number[]>; at: Set<string>; version: string } | null> {
  const read = await candidatesOf(host, guid, refs, also);
  if (!read) return null;
  const rows = new Map<string, number[]>();
  const at = new Set<string>();
  for (const track of read.tracks) {
    const row = track.index;
    if (row === undefined) continue;
    const keys = new Set([
      keyOf({ path: track.path ?? '', subsong: track.subsong ?? 0 }),
      keyOf(refOf(track.handle ?? '')),
    ]);
    for (const key of keys) {
      if (row === also) at.add(key);
      rows.set(key, [...(rows.get(key) ?? []), row]);
    }
  }
  for (const list of rows.values()) list.sort((a, b) => a - b);
  return { rows, at, version: read.version };
}

/** 一首曲目（句柄或原样路径，分轨带 `|subsong:N`）在列表里出现的行，升序；读失败为 null */
export async function rowsOfTrack(
  host: Pick<PlaySequenceFace, 'playlist'>,
  guid: string,
  handle: string,
): Promise<number[] | null> {
  const ref = refOf(handle);
  const found = await rowsOf(host, guid, [ref]);
  return found && (found.rows.get(keyOf(ref)) ?? []);
}

/** 锚点之后，序列末尾有几行是自动播放接上的；读不到时按没有处理 */
async function autoplayRows(
  store: Store,
  host: { playlist: Pick<typeof fb.playlist, 'getTracks'> },
  { guid, row, total }: Spot,
): Promise<number> {
  const keys = store.get(autoplayKeysAtom);
  const span = Math.min(keys.size, total - row - 1);
  if (span <= 0) return 0;
  const read = await settle(() =>
    host.playlist.getTracks(guid, total - span, span, undefined, FIELDS),
  );
  if (read?.success !== true) return 0;
  const tracks = read.tracks.map(({ path = '', subsong = 0 }) => ({ path, subsong }));
  return tailLength(tracks, keys);
}

/** 同一首出现多次时挪哪一行：锚点之后最近的一次，之后没有就取之前最近的一次 */
function pick(rows: readonly number[], anchor: number): number | undefined {
  return rows.find((row) => row > anchor) ?? rows.filter((row) => row < anchor).at(-1);
}

const FALLBACK = Symbol('fallback');

/** 放进播放序列的一批：现在的位置，与从别处挪过来的几首原来的行（升序） */
export interface Inserted extends AddedFiles {
  readonly moved: readonly { readonly row: number; readonly track: TrackRef }[];
}

async function place(
  store: Store,
  host: PlaySequenceFace,
  handles: readonly string[],
  where: EnqueuePlace | InsertSpot,
  current: () => boolean,
): Promise<Inserted | false | typeof FALLBACK> {
  const spot = await spotOf(store, host);
  if (!current()) return false;
  if (!spot) return FALLBACK;
  const refs = [
    ...new Map(handles.map((handle) => [keyOf(refOf(handle)), refOf(handle)])).values(),
  ];
  const found = await rowsOf(host, spot.guid, refs, spot.row);
  if (!found || !current()) return false;
  const moved: { row: number; track: TrackRef }[] = [];
  const block: string[] = [];
  for (const ref of refs) {
    const key = keyOf(ref);
    // 对正在播的这首不做任何事：挪走它会让核心接不上后续
    if (spot.beside ? spot.beside.has(trackKeyOf(ref)) : found.at.has(key)) continue;
    // 锚点那一行不挪：在播的是序列外的曲目时，要靠它认出接着放哪一行
    const row = pick(found.rows.get(key)?.filter((at) => at !== spot.row) ?? [], spot.row);
    if (row !== undefined) moved.push({ row, track: ref });
    block.push(ref.subsong > 0 ? `${ref.path}|subsong:${ref.subsong}` : ref.path);
  }
  moved.sort((a, b) => a.row - b.row);
  let target: number;
  if (where === 'next') target = spot.row + 1;
  else if (where !== 'last' && where.list === spot.guid && where.total === spot.total) {
    target = where.before;
  } else target = spot.total - (await autoplayRows(store, host, spot));
  const placed: Inserted = {
    guid: spot.guid,
    start: target - moved.filter(({ row }) => row < target).length,
    count: block.length,
    moved,
  };
  if (block.length === 0) return placed;
  if (!current()) return false;
  adoptAutoplay(store, refs);
  // 先插后删：中途失败时留下的是多出的一行，不会把曲目从序列里弄丢
  const inserted = await settle(() =>
    host.playlist.insertTracks(spot.guid, target, block, found.version),
  );
  if (inserted?.success !== true || inserted.addedCount !== block.length) return false;
  if (moved.length === 0) return placed;
  // 新的一块已经插入，原来的行不论 current() 都要删，否则同一首在序列里出现两次
  const gone = await settle(() =>
    host.playlist.removeTracks(
      spot.guid,
      moved.map(({ row }) => (row >= target ? row + block.length : row)),
      inserted.contentVersion,
    ),
  );
  return gone?.success === true && placed;
}

/**
 * 把一批曲目放进播放序列：`next` 成为当前曲目的下一首（停止时排在续播那一行后面），`last` 追加到末尾，
 * 自动播放接上的曲目排在它们后面。
 * 已在序列里的挪过去、不复制，不在的插入；一批按给出的顺序成一块，连续执行时 `next` 后放的先播
 *
 * 在播的列表不是播放序列，或找不到锚点时（见 `spotOf`），退回写 foobar2000 的插播队列。专用列表因别的操作正忙
 * （起播、换址）时不执行，答 `'busy'`
 */
export async function placeInSequence(
  store: Store,
  host: PlaySequenceFace,
  handles: readonly string[],
  where: EnqueuePlace,
  current: () => boolean = () => true,
): Promise<boolean | 'busy'> {
  if (handles.length === 0 || !current()) return false;
  return exclusive(store, async () => {
    const placed = await serializeQueue(() => place(store, host, handles, where, current));
    if (placed === FALLBACK) return enqueuePaths(host, handles, where, current);
    return placed !== false;
  });
}

export interface InsertInSequenceFace extends PlaySequenceFace, UpNextEditFace {
  playlist: PlaySequenceFace['playlist'] & UpNextEditFace['playlist'];
}

/**
 * 同 `placeInSequence`，放在 `at` 这个位置，null 同 `last`；答放到了哪里，没放成时为 null。`at` 是插播队列里的位置，
 * 或退回写插播队列时，答的 `guid` 为 null。播放序列在定下位置之后变过时放到末尾
 */
export function insertInSequence(
  store: Store,
  host: InsertInSequenceFace,
  handles: readonly string[],
  at: InsertSpot | null,
): Promise<Inserted | null | 'busy'> {
  return exclusive(store, async () => {
    const inQueue = at?.list === null;
    if (!inQueue) {
      const placed = await serializeQueue(() =>
        place(store, host, handles, at ?? 'last', () => true),
      );
      if (placed !== FALLBACK) return placed || null;
    }
    const start = inQueue ? at.before : 'last';
    const queued = await enqueuePaths(host, handles, start);
    return queued ? { guid: null, start: 0, count: handles.length, moved: [] } : null;
  });
}

/** 撤销 `insertInSequence`：拿掉放进去的几行，挪过来的几首回到原来的行。`version` 是放好之后的内容版本 */
export async function revertInsert(
  host: InsertInSequenceFace,
  { guid, start, count, moved }: Inserted,
  version: string,
): Promise<{ readonly success: boolean }> {
  if (guid === null) return { success: false };
  const rows = Array.from({ length: count }, (_, offset) => start + offset);
  const gone = await settle(() => host.playlist.removeTracks(guid, rows, version));
  if (gone?.success !== true) return { success: false };
  if (moved.length === 0) return { success: true };
  const back = await undoEdit(host, {
    kind: 'remove',
    guid,
    rows: moved.map(({ row }) => row),
    items: moved.map(({ track }) => track),
    version: gone.contentVersion,
  });
  return { success: back !== null && back !== 'stale' };
}

export interface AppendFilesFace {
  queue: PlaySequenceFace['queue'];
  playlist: SpotFace['playlist'] & Pick<typeof fb.playlist, 'add' | 'reorder'>;
  player: PlaySequenceFace['player'];
}

async function append(
  store: Store,
  host: AppendFilesFace,
  paths: readonly string[],
  at: InsertSpot | null,
): Promise<AddedFiles | AddFilesFailure> {
  const inQueue = at?.list === null;
  const spot = inQueue ? null : await spotOf(store, host);
  if (spot) {
    if (at?.list === spot.guid) return addFiles(host, spot.guid, paths, at);
    const { guid, total } = spot;
    const before = total - (await autoplayRows(store, host, spot));
    return addFiles(host, guid, paths, before < total ? { list: guid, before, total } : null);
  }
  const queued = await settle(() => host.queue.getCount());
  if (queued?.success !== true) return { failed: queued?.code };
  const start = inQueue ? Math.min(at.before, queued.count) : queued.count;
  const answer = await settle(() => host.queue.insertNext([...paths], start));
  return answer?.success === true
    ? { guid: null, start, count: answer.insertedCount + answer.movedCount }
    : { failed: answer?.code };
}

/**
 * 把磁盘上的文件与文件夹加到播放序列末尾（自动播放接上的曲目之前），处理见 `addFiles`；已在序列里的曲目不挪动，会再出现一次。
 * 何时退回写插播队列、何时答 `'busy'` 与 `placeInSequence` 相同。`at` 是播放序列或插播队列里的一个位置时插在那里，
 * 播放序列在这之前换成了别的列表时不理会它
 */
export function appendFiles(
  store: Store,
  host: AppendFilesFace,
  paths: readonly string[],
  at: InsertSpot | null = null,
): Promise<AddedFiles | AddFilesFailure | 'busy'> {
  return exclusive(store, () => serializeQueue(() => append(store, host, paths, at)));
}

/**
 * 把自动播放取到的一批接在播放序列末尾，已在序列里的略去。答接上的几首的曲目键。末行已不是 `after`
 * （曲目键，取这一批期间序列变了），或在播的列表不是播放序列时不接，答 null
 */
export function appendAutoplay(
  store: Store,
  host: PlaySequenceFace,
  paths: readonly string[],
  after: string,
): Promise<readonly string[] | null | 'busy'> {
  return exclusive(store, () =>
    serializeQueue(async () => {
      const spot = await spotOf(store, host);
      if (!spot) return null;
      const last = await settle(() =>
        host.playlist.getTracksAt(spot.guid, [spot.total - 1], undefined, FIELDS),
      );
      const row = last?.success === true ? last.tracks[0] : undefined;
      if (!row || trackKeyOf({ path: row.path ?? '', subsong: row.subsong ?? 0 }) !== after)
        return null;
      const refs = paths.map(refOf);
      const found = await rowsOf(host, spot.guid, refs);
      if (!found) return null;
      const fresh = refs.filter((ref) => !found.rows.has(keyOf(ref)));
      if (fresh.length === 0) return [];
      const keys = store.get(autoplayKeysAtom);
      const added = fresh.map(trackKeyOf);
      // 先记下再插入：列表变动的事件早于应答，晚记的话这几行会先画成用户加入的
      setAutoplayKeys(store, [...keys, ...added]);
      const inserted = await settle(() =>
        host.playlist.insertTracks(
          spot.guid,
          spot.total,
          fresh.map((ref) => ref.path),
          found.version,
        ),
      );
      if (inserted?.success === true) return added;
      setAutoplayKeys(store, keys);
      return null;
    }),
  );
}

/** 从播放序列末尾撤下自动播放接上、还没播到的曲目；正在播放的那一首留着 */
export function dropAutoplay(store: Store, host: PlaySequenceFace): Promise<boolean | 'busy'> {
  return exclusive(store, () =>
    serializeQueue(async () => {
      const spot = await spotOf(store, host);
      const count = spot ? await autoplayRows(store, host, spot) : 0;
      if (!spot || count === 0) return true;
      const rows = Array.from({ length: count }, (_, at) => spot.total - count + at);
      const read = await settle(() =>
        host.playlist.getTracksAt(spot.guid, rows, undefined, FIELDS),
      );
      if (read?.success !== true || read.total !== spot.total) return false;
      const gone = await settle(() =>
        host.playlist.removeTracks(spot.guid, rows, read.contentVersion),
      );
      return gone?.success === true;
    }),
  );
}
