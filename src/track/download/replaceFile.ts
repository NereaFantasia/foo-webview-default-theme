// 用音质更高的新文件换掉原来的：原来的移进回收站，播放列表里的条目跟着换

import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import type { FinishResult, MoveResult } from './finishDownload.ts';
import { fileKey } from './downloadedFiles.ts';
import { pathBeside } from './naming.ts';

export interface ReplaceHost {
  readonly file: Pick<typeof fb.file, 'delete' | 'exists'>;
  readonly metadata: Pick<typeof fb.metadata, 'read'>;
  readonly playlist: Pick<
    typeof fb.playlist,
    'getAll' | 'getMatchingRows' | 'insertTracks' | 'removeTracks'
  >;
}

const MAX_COPIES = 99;

/** 要等宿主报告结果的几个文件操作 */
export interface FileSteps {
  /** 不覆盖已有的文件 */
  move(source: string, destination: string): Promise<MoveResult>;
  /** 移进回收站，成功答 true */
  trash(path: string): Promise<boolean>;
  /** 原样写一遍标签，宿主随即读入这个文件的信息 */
  touch(path: string): Promise<unknown>;
}

/** 原文件的标签，读不出时为空。用户改过的标签据此带到新文件上 */
export async function tagsOf(host: ReplaceHost, path: string): Promise<Record<string, string[]>> {
  const answer = await settle(() => host.metadata.read(path));
  if (!answer?.success) return {};
  return Object.fromEntries(
    Object.entries(answer.tags).flatMap(([name, value]) => {
      const values = [value].flat().filter((item): item is string => typeof item === 'string');
      return values.length ? [[name, values]] : [];
    }),
  );
}

/**
 * 各播放列表里的 `from` 在原位换成 `to`，换过任何一条答 true。自动播放列表自己更新；锁着的列表宿主拒收，保持原样
 */
async function relinkPlaylists(host: ReplaceHost, from: string, to: string): Promise<boolean> {
  const all = await settle(() => host.playlist.getAll());
  let changed = false;
  if (!all?.success) return changed;
  for (const { guid, isAutoplaylist, trackCount } of all.playlists) {
    if (isAutoplaylist || !trackCount) continue;
    const found = await settle(() => host.playlist.getMatchingRows(`"%path%" IS "${from}"`, guid));
    if (!found?.success) continue;
    let version = found.contentVersion;
    // 每换一行，行数不变，前后各行的位置也不变
    for (const row of found.items) {
      const inserted = await settle(() => host.playlist.insertTracks(guid, row, [to], version));
      if (!inserted?.success || !inserted.addedCount) break;
      changed = true;
      const removed = await settle(() =>
        host.playlist.removeTracks(guid, [row + 1], inserted.contentVersion),
      );
      if (!removed?.success) break;
      version = removed.contentVersion;
    }
  }
  return changed;
}

/**
 * 新文件放到 `old` 的位置，只换扩展名。先移到旁边、确认放得下，再动原来的文件；
 * 原来的文件移不走（如正在播放）时撤掉新文件，原样留着
 */
export async function replaceFile(
  host: ReplaceHost,
  steps: FileSteps,
  staged: string,
  extension: string,
  old: string,
): Promise<FinishResult> {
  const target = pathBeside(old, extension);
  let aside: string | null = null;
  let moved: MoveResult = 'exists';
  for (let copy = 2; moved === 'exists' && copy <= MAX_COPIES; copy += 1) {
    aside = pathBeside(old, extension, copy);
    if (!target || !aside) return { outcome: 'path-too-long' };
    moved = await steps.move(staged, aside);
  }
  if (moved !== 'saved' || !target || !aside)
    return { outcome: moved === 'path-too-long' ? moved : 'move-failed' };
  if (!(await steps.trash(old))) {
    // 等结果超时时，原来的文件可能已经移走；确认它不在了就继续，不能把新文件也删掉
    const found = await settle(() => host.file.exists(old));
    if (!found?.success || found.exists) {
      const left = aside;
      await settle(() => host.file.delete(left, { moveToTrash: false }));
      return { outcome: 'replace-failed' };
    }
  }
  const path = (await steps.move(aside, target)) === 'saved' ? target : aside;
  // 按路径插入的条目没有曲目信息；文件不在媒体库里时，宿主不会自行读取
  if (fileKey(path) !== fileKey(old) && (await relinkPlaylists(host, old, path)))
    await steps.touch(path);
  return { outcome: 'saved', path };
}
