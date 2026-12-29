import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import {
  addFiles,
  createPlaylist,
  type AddedFiles,
  type AddFilesFailure,
} from '../../host/hostPlaylists.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { Store } from '../../kit/store.ts';
import { appendFiles, type AppendFilesFace } from '../../playback/playSequence.ts';
import { isVideoPath } from '../mediaKind.ts';
import { NEW_PLAYLIST_DROP, QUEUE_DROP, type DropLoad } from './dropTarget.ts';

export interface FileDropFace extends AppendFilesFace {
  dnd: Pick<typeof fb.dnd, 'getPathsAsync'>;
  discovery: Pick<typeof fb.discovery, 'getInputFormats'>;
  playlist: AppendFilesFace['playlist'] & Pick<typeof fb.playlist, 'create' | 'remove'>;
}

/** 播放列表文件与压缩包。宿主列出的可播放格式不含它们，加入时照样展开 */
const CONTAINER = /\.(?:m3u8?|pls|fpl|asx|xspf|zip|rar|7z|gz)$/i;

const nameOf = (path: string) => path.slice(path.lastIndexOf('\\') + 1);

/** `masks` 是宿主给出的文件名掩码，如 `*.flac`；没有扩展名的当作文件夹 */
function isPlayable(path: string, masks: readonly string[]): boolean {
  const name = nameOf(path).toLowerCase();
  return (
    !name.includes('.') ||
    CONTAINER.test(name) ||
    isVideoPath(name) ||
    masks.some((mask) => (mask.startsWith('*') ? name.endsWith(mask.slice(1)) : name === mask))
  );
}

/** 只拖入一个文件夹或一个播放列表文件时，新列表用它的名字 */
function listNameOf(paths: readonly string[], folder: boolean): string | null {
  const [only] = paths;
  if (only === undefined || paths.length > 1) return null;
  if (folder) return nameOf(only) || null;
  return CONTAINER.test(only) ? nameOf(only).replace(/\.[^.]*$/, '') : null;
}

/**
 * 从外部拖入的文件怎么加进去。答的函数在 `drop` 事件里同步调用：条目只在事件处理期间读得到
 *
 * 宿主展开文件夹时会过滤，直接给出的文件则一律加成一行，所以放不了的文件在这里先去掉
 */
export function createFileLoads(
  store: Store,
  host: FileDropFace,
): (data: DataTransfer) => DropLoad {
  /** 加入新列表；一首都没加进去时不留下空列表 */
  async function addToNew(
    paths: readonly string[],
    folder: boolean,
  ): Promise<AddedFiles | AddFilesFailure> {
    const name = listNameOf(paths, folder) ?? store.get(translateAtom)('album.newPlaylist');
    const created = await createPlaylist(host, name);
    if (created?.success !== true) return { failed: created?.code };
    const added = await addFiles(host, created.guid, paths);
    if ('failed' in added || added.count === 0) {
      await settle(() => host.playlist.remove(created.guid));
    }
    return added;
  }

  return (data) => {
    // 次序与宿主给的路径相同
    const folders = [...data.items]
      .filter((item) => item.kind === 'file')
      .map((item) => item.webkitGetAsEntry()?.isDirectory ?? false);
    return {
      async add(target, spot) {
        const dropped = await settle(() => host.dnd.getPathsAsync());
        if (dropped?.success !== true || dropped.paths.length === 0) {
          return { failed: 'drop.failed' };
        }
        const formats = await settle(() => host.discovery.getInputFormats());
        const masks =
          formats?.success === true
            ? formats.fileTypes.flatMap(({ mask }) => mask.toLowerCase().split(';'))
            : null;
        // 快捷方式换成它指向的文件
        const usable = dropped.paths
          .map((path, index) => ({
            path: dropped.resolvedPaths[index] ?? path,
            folder: folders[index] ?? false,
          }))
          .filter(({ path, folder }) => folder || masks === null || isPlayable(path, masks));
        const paths = usable.map(({ path }) => path);
        if (paths.length === 0) return { failed: 'drop.nothingPlayable' };

        const added =
          target === QUEUE_DROP
            ? await appendFiles(store, host, paths, spot)
            : target === NEW_PLAYLIST_DROP
              ? await addToNew(paths, usable[0]?.folder ?? false)
              : await addFiles(host, target, paths, spot);
        if (added === 'busy') return { failed: 'album.busy' };
        if ('failed' in added) {
          if (added.failed === 'NOT_FOUND') return { failed: 'drop.nothingPlayable' };
          return { failed: added.failed === 'PERMISSION_DENIED' ? 'drop.denied' : 'drop.failed' };
        }
        return added.count === 0 ? { failed: 'drop.nothingPlayable' } : added;
      },
    };
  };
}
