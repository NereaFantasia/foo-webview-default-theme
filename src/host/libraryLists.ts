import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { settle } from './hostCall.ts';

// 宿主持有的曲目列表（`library.createList`）：曲目留在宿主，页面按位置读行或加入播放列表，路径不经过页面。
// 列表归当前文档，导航时宿主全部撤销；每个文档至多 16 份，超出时宿主淘汰最久未用的一份

export interface LibraryListsFace {
  library: Pick<
    typeof fb.library,
    'createList' | 'getListTracks' | 'addListToPlaylist' | 'releaseList'
  >;
}

/** 宿主持有的一份列表 */
export interface HostList {
  readonly listId: string;
  readonly total: number;
}

/** 读回列表 handle 时每页的行数：分页读，每次只占宿主主线程一小段 */
const HANDLE_PAGE = 20_000;

/** 按查询与排序在宿主建一份列表交给 `run`，结束后释放，失败与取消也释放。建不成时为 null */
export async function withLibraryList<T>(
  host: LibraryListsFace,
  query: string,
  sort: string,
  run: (list: HostList) => Promise<T>,
): Promise<T | null> {
  const made = await settle(() => host.library.createList(query, sort));
  if (!made || made.success === false) return null;
  const { listId, total } = made;
  try {
    return await run({ listId, total });
  } finally {
    await settle(() => host.library.releaseList(listId));
  }
}

/**
 * 按页读整份列表，每页按次序交给 `take`。`fields` 省略时每行是完整的曲目行。读失败或取消时答假，`take` 抛出的
 * 错误照样抛出
 */
export async function readListPages(
  host: LibraryListsFace,
  list: HostList,
  limit: number,
  fields: string[] | undefined,
  current: () => boolean,
  take: (tracks: LibraryTrackPartial[]) => void | Promise<void>,
): Promise<boolean> {
  let read = 0;
  while (read < list.total) {
    if (!current()) return false;
    const offset = read;
    const page = await settle(() =>
      host.library.getListTracks(list.listId, { offset, limit, fields }),
    );
    if (!page || page.success === false || page.tracks.length === 0) return false;
    read += page.tracks.length;
    await take(page.tracks);
  }
  return true;
}

/** 整份列表的 handle，按列表次序；读失败或取消时为 null */
export async function readListHandles(
  host: LibraryListsFace,
  list: HostList,
  current: () => boolean,
): Promise<string[] | null> {
  const handles: string[] = [];
  const read = await readListPages(host, list, HANDLE_PAGE, ['handle'], current, (tracks) => {
    for (const track of tracks) handles.push(track.handle ?? '');
  });
  return read ? handles : null;
}

/** `wanted` 各自在 `listed` 里的位置；有一首不在里面时为 null */
export function positionsOf(listed: readonly string[], wanted: readonly string[]): number[] | null {
  const at = new Map(listed.map((handle, position) => [handle, position]));
  const found: number[] = [];
  for (const handle of wanted) {
    const position = at.get(handle);
    if (position === undefined) return null;
    found.push(position);
  }
  return found;
}
