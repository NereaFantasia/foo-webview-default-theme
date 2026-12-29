import type { Track } from 'foo-webview-sdk';
import type { Translate } from '../../i18n/translate.ts';
import type { QueueMenuTarget } from './QueueMenu.tsx';
import type { QueueServices } from './queueServices.ts';
import type { UpNextView } from './upNextModel.ts';
import { sequenceRows, upNextEditable } from './upNextEdits.ts';

/** 发送到新播放列表时起的名字：一首写标题，同一张专辑写专辑名，否则写「某某 等 N 首」 */
export function newListName(
  t: Translate,
  shown: readonly { readonly title: string; readonly track: Pick<Track, 'album'> }[],
): string {
  const [first] = shown;
  if (!first) return '';
  if (shown.length === 1) return first.title;
  const { album } = first.track;
  return album && shown.every(({ track }) => track.album === album)
    ? album
    : t('trackMenu.batchName', { first: first.title, count: shown.length, rest: shown.length - 1 });
}

export interface QueueRowCommands {
  /** 播放右键落在的那一行。此刻不能播时为 null */
  readonly play: (() => void) | null;
  readonly next: () => void;
  readonly enqueue: () => void;
  /** 只有插播队列里的行有 */
  readonly moveToTop: (() => void) | null;
  /** 从所在的一段里移除。「接下来」来自用户自己的播放列表时不能移除，为 null */
  readonly remove: (() => void) | null;
}

export interface QueueRowCommandDeps {
  readonly target: QueueMenuTarget;
  /** 与 `target.rows` 一一对应 */
  readonly tracks: readonly Pick<Track, 'handle'>[];
  readonly services: Pick<QueueServices, 'actions' | 'commands' | 'deps'>;
  readonly upNext: UpNextView;
  /** 插播队列的第一行 */
  readonly head: string | null;
  /** 命令都经它执行，由它提示失败 */
  readonly perform: (command: () => Promise<boolean>) => void;
  /** 在播放之前调用 */
  readonly onPlay?: () => void;
}

/** 队列行菜单里的命令，除播放外作用于 `target` 的全部行 */
export function queueRowCommands({
  target,
  tracks,
  services: { actions, commands, deps },
  upNext,
  head,
  perform,
  onPlay,
}: QueueRowCommandDeps): QueueRowCommands {
  const { rows, anchor } = target;
  const queued = anchor.kind === 'queued';
  const source = upNext.list;
  const handles = tracks.map((track) => track.handle);
  const keys = rows.map((row) => row.key);
  const start = (): (() => void) | null => {
    if (queued) return () => perform(() => actions.playNow(anchor.key));
    if (target.play) return target.play;
    const { row } = anchor;
    if (!source || row === null) return null;
    return () => perform(() => commands.playFrom(source.guid, row, anchor.track.handle));
  };
  const play = start();
  // 插播队列里的行仍在插播队列里挪：放进播放序列的话，它从插播队列播一次，轮到序列时又播一次
  const place = queued ? commands.requeue : commands.enqueue;
  const removable =
    anchor.kind === 'upnext' && source && upNextEditable(upNext, deps.libraryList) ? source : null;
  return {
    play:
      play &&
      (() => {
        onPlay?.();
        play();
      }),
    next: () => perform(() => place(handles, 'next')),
    enqueue: () => perform(() => place(handles, 'last')),
    moveToTop: queued
      ? () =>
          perform(() =>
            rows.length === 1 ? actions.moveToTop(anchor.key) : actions.move(keys, head),
          )
      : null,
    remove: queued
      ? () => perform(() => actions.remove(keys))
      : removable
        ? () => perform(() => actions.removeUpNext(removable.guid, sequenceRows(rows)))
        : null,
  };
}
