import { fb } from 'foo-webview-sdk/bridge';
import { settle } from './hostCall.ts';

/**
 * 媒体库与在线音乐起播时专用的后台影子播放列表名称（供宿主按序衔接播放）
 * 保持硬编码名称而不纳入国际化，确保多语言切换时能准确命中同一张列表
 */
export const LIBRARY_VIEW_PLAYLIST = '[Library View]';

/** 开电台之前的播放序列的副本，留着恢复原队列用；名字同样不纳入国际化 */
export const RADIO_RETURN_PLAYLIST = '[Radio Return]';

/**
 * 宿主与主题内部专用的保留播放列表名称集合（在侧边栏、发送目标列表等界面交互中一律隐藏过滤）
 * - `[WebView Queue]`: `queue.add` 内部入队缓冲列表
 * - `__webview_buffer__`: JIT 队列影子列表（宿主内部只读加锁）
 * - `LIBRARY_VIEW_PLAYLIST`: 媒体库/在线曲目起播承载列表
 * - `RADIO_RETURN_PLAYLIST`: 开电台之前的播放序列的副本
 */
export const HOST_PLAYLIST_NAMES: readonly string[] = [
  '[WebView Queue]',
  '__webview_buffer__',
  LIBRARY_VIEW_PLAYLIST,
  RADIO_RETURN_PLAYLIST,
];

export function isHostPlaylist(name: string): boolean {
  return HOST_PLAYLIST_NAMES.includes(name);
}

/** 新列表的名字：重名就加「 (2)」「 (3)」…，直到不重 */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})`;
    if (!names.has(candidate)) return candidate;
  }
}

/** 此刻的列表清单，读不到时为空 */
async function readLists(host: { playlist: Pick<typeof fb.playlist, 'getAll'> }) {
  const all = await settle(() => host.playlist.getAll());
  return all?.success === true ? all.playlists : [];
}

/** 新建一张播放列表。名字与已有的列表重名时加序号，读不到列表清单时用原名 */
export async function createPlaylist(
  host: { playlist: Pick<typeof fb.playlist, 'getAll' | 'create'> },
  name: string,
) {
  const taken = (await readLists(host)).map((list) => list.name);
  return settle(() => host.playlist.create(uniqueName(name, taken)));
}

/** 外部文件加到了哪里：`guid` 这张列表的第 `start` 行起 `count` 首；`guid` 为 null 时加进的是 foobar2000 的插播队列 */
export interface AddedFiles {
  readonly guid: string | null;
  readonly start: number;
  readonly count: number;
}

/**
 * 插入的位置：`list` 这张列表第 `before` 行之前，`total` 是定下位置时的总行数。`list` 为 null 时指 foobar2000 的
 * 插播队列
 */
export interface InsertSpot {
  readonly list: string | null;
  readonly before: number;
  readonly total: number;
}

/** 没有加进去：宿主给出的错误码，没有应答时为 undefined */
export interface AddFilesFailure {
  readonly failed: string | undefined;
}

/**
 * 把磁盘上的文件与文件夹加到列表末尾，由 foobar2000 展开、去重并排序。文件多时 foobar2000 弹出进度框，
 * 加完才应答。直接给出的文件不论能否播放都会加进去，调用方先行过滤；任一路径不允许读取时整批被拒
 *
 * 宿主只能按路径追加，所以给了 `spot` 时先追加再挪过去。加入期间总行数变了或没能挪动时，留在末尾
 */
export async function addFiles(
  host: { playlist: Pick<typeof fb.playlist, 'add' | 'reorder'> },
  guid: string,
  paths: readonly string[],
  spot: InsertSpot | null = null,
): Promise<AddedFiles | AddFilesFailure> {
  const answer = await settle(() => host.playlist.add(guid, [...paths]));
  if (answer?.success !== true) return { failed: answer?.code };
  const { countBefore: start, addedCount: count } = answer;
  const added: AddedFiles = { guid, start, count };
  if (spot === null || count === 0 || spot.total !== start || spot.before >= start) return added;
  const { before } = spot;
  const order = Array.from({ length: start + count }, (_, row) => {
    if (row < before) return row;
    return row < before + count ? start + row - before : row - count;
  });
  const moved = await settle(() => host.playlist.reorder(guid, order));
  return moved?.success === true ? { guid, start: before, count } : added;
}

export interface AutoplaylistFace {
  playlist: Pick<
    typeof fb.playlist,
    'getAll' | 'getAutoplaylistQuery' | 'createAutoplaylist' | 'remove' | 'setActive'
  >;
}

/** 自动播放列表的规则。缺省值与宿主相同：`sort` 为空串，`keepSorted` 为 false */
export interface AutoplaylistRules {
  readonly query: string;
  readonly sort?: string;
  readonly keepSorted?: boolean;
}

/**
 * 按规则取一张自动播放列表并设为活动列表，答它的 GUID。已有查询与排序都相同的自动播放列表时用那一张，
 * 否则新建，名字重名时加序号。宿主读不出查询的列表（别的提供者建的）不参与比较。
 * 失败时答 null；新建之后 `current()` 变为 false 时删掉新建的那张，同样答 null
 */
export async function activateAutoplaylist(
  host: AutoplaylistFace,
  name: string,
  rules: AutoplaylistRules,
  current: () => boolean = () => true,
): Promise<string | null> {
  if (!current()) return null;
  const sort = rules.sort ?? '';
  const lists = await readLists(host);
  let guid: string | null = null;
  for (const list of lists) {
    if (!list.isAutoplaylist || isHostPlaylist(list.name)) continue;
    const read = await settle(() => host.playlist.getAutoplaylistQuery(list.guid));
    if (read?.success === true && read.query === rules.query && read.sort === sort) {
      guid = list.guid;
      break;
    }
  }
  if (!current()) return null;
  if (guid === null) {
    const taken = lists.map((list) => list.name);
    const keepSorted = rules.keepSorted ?? false;
    const created = await settle(() =>
      host.playlist.createAutoplaylist(uniqueName(name, taken), rules.query, sort, keepSorted),
    );
    if (!created || created.success === false) return null;
    if (!current()) {
      await settle(() => host.playlist.remove(created.guid));
      return null;
    }
    guid = created.guid;
  }
  const active = await settle(() => host.playlist.setActive(guid));
  return active?.success === true ? guid : null;
}
