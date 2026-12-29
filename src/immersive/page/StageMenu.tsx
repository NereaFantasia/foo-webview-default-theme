import { useStore } from 'jotai/react';
import { useContext, useState } from 'react';
import { albumKeyOf, trackPathOf } from '../../host/libraryContract.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import { pathOf } from '../../playback/queue/queueMenu.ts';
import { QueueMenu } from '../../playback/queue/QueueMenu.tsx';
import type { RowPoint } from '../../playback/queue/QueueRow.tsx';
import { queueKey } from '../../playback/queue/queueServices.ts';
import { menuTargetOf, type CoverflowMenuTarget } from '../coverflow/menuTarget.ts';
import { albumShelfKey } from '../jewel-case/albumShelf.ts';
import { browseOnPlay } from '../jewel-case/caseItems.ts';
import type { QueueEntries } from '../jewel-case/useQueueEntries.ts';
import type { CoverflowItem } from '../scene/coverflowItems.ts';
import { useSceneActions } from '../scene/sceneContext.ts';
import { ShelfMenusContext } from './shelfMenus.ts';
import type { useAlbumShelf } from './useAlbumShelf.ts';

type Shelf = Pick<ReturnType<typeof useAlbumShelf>, 'entries' | 'albumOf' | 'rowOf'>;

/** 舞台此刻开着的菜单：队列里的一首、架上的一张专辑，或专辑曲目表里的一行 */
type StageMenuRequest =
  | {
      readonly kind: 'queue';
      /** 菜单开在哪只盒子上。曲目表里不在队列中的一行没有自己的盒子，是展开着的那只 */
      readonly key: string;
      readonly target: CoverflowMenuTarget;
      readonly lead: readonly ContextMenuEntry[];
    }
  | {
      readonly kind: 'album';
      readonly key: string;
      readonly at: RowPoint;
      readonly lead: readonly ContextMenuEntry[];
    }
  | { readonly kind: 'track'; readonly key: string; readonly at: RowPoint };

interface StageMenuDeps {
  readonly albumsOn: boolean;
  readonly items: readonly CoverflowItem[];
  readonly extras: QueueEntries['extras'];
  readonly shelf: Shelf;
  /** 起播条目表里的一项；`restart` 时正在播放的那一项从头重播 */
  readonly play: (key: string, restart?: boolean) => void;
}

/**
 * 舞台的右键菜单开在哪个对象上。打开前先让对应的菜单服务定下作用对象：队列状态是队列菜单；
 * 专辑状态落在曲目表的一行上是曲目菜单，否则是专辑菜单。整库曲目里还没有那一行时按专辑菜单开
 */
export function useStageMenu({ albumsOn, items, extras, shelf, play }: StageMenuDeps) {
  const [request, setRequest] = useState<StageMenuRequest | null>(null);
  const queue = useService(queueKey);
  const source = useService(albumShelfKey);
  const sceneActions = useSceneActions();
  const store = useStore();
  /** `key` 是盒子的键；`row` 是落在曲目表的哪一行，`lead` 是舞台给的盒子命令 */
  const open = (key: string, at: RowPoint, lead: readonly ContextMenuEntry[], row?: string) => {
    if (albumsOn) {
      const hit = row === undefined ? undefined : shelf.rowOf(row);
      if (row !== undefined && hit) {
        const owner = shelf.entries.find((entry) => entry.key === hit.entry);
        // 「播放」同点这一行，正在播放的那一首也从头放；浏览停在这张上，直到它成了正在播放。
        // 菜单开着时整库曲目可能重读，起播前按路径重新认出这一首，认不出就不放
        const path = trackPathOf(hit.track);
        source.prepareTrackMenu(hit.track, () => {
          const rows = store.get(source.tracks).get(albumKeyOf(hit.album)) ?? [];
          const index = rows.findIndex((track) => trackPathOf(track) === path);
          if (index < 0) return;
          sceneActions.browse(owner && !owner.current ? owner.key : null);
          void source.play(hit.album, index);
        });
        setRequest({ kind: 'track', key: row, at });
        return;
      }
      const album = shelf.albumOf(key);
      if (!album) return;
      source.prepareMenu(album);
      setRequest({ kind: 'album', key, at, lead });
      return;
    }
    const extra = row === undefined ? undefined : extras.get(row);
    const item = extra ?? items.find((entry) => entry.key === key);
    const target = item && menuTargetOf(item, items, at, () => play(item.key, true));
    if (!item?.track || !target) return;
    void queue.menu.prepare([pathOf(item.track)]);
    // 不在队列中的曲目借用播放记录的菜单，副标题只写艺人
    const menu = extra ? { ...target.menu, subtitle: extra.track.artist } : target.menu;
    setRequest({ kind: 'queue', key, target: { ...target, menu }, lead });
  };
  return { request, open, close: () => setRequest(null) };
}

/**
 * 渲染 `useStageMenu` 开着的菜单。队列菜单与专辑菜单最上面是舞台的命令（`withStage` 在盒子命令之后接上
 * 「排序」与侧栏开合）；曲目菜单不带，合上与翻面在曲目表空白处的菜单里
 *
 * 专辑菜单与曲目菜单关着时也挂着（`at` 为 null），同媒体库页面的用法。两份菜单卸掉时丢弃还没取回的曲目、
 * 「发送到」的目标与命令树；开着挂上的话，开发时 StrictMode 先卸再挂，刚开始取的就被丢弃，菜单项一直置灰
 */
export function StageMenu({
  request,
  items,
  extras,
  shelf,
  withStage,
  onClose,
}: {
  readonly request: StageMenuRequest | null;
  readonly items: readonly CoverflowItem[];
  readonly extras: QueueEntries['extras'];
  readonly shelf: Shelf;
  readonly withStage: (lead: readonly ContextMenuEntry[]) => ContextMenuEntry[];
  readonly onClose: () => void;
}) {
  const menus = useContext(ShelfMenusContext);
  const sceneActions = useSceneActions();
  const queue = request?.kind === 'queue' ? request : null;
  const album = request?.kind === 'album' ? request : null;
  const track = request?.kind === 'track' ? request : null;
  const albumEntry = album && shelf.entries.find((entry) => entry.key === album.key);
  return (
    <>
      {queue && (
        <QueueMenu
          target={queue.target.menu}
          lead={withStage(queue.lead)}
          isCurrent={() =>
            extras.has(queue.target.itemKey) ||
            items.some((item) => item.key === queue.target.itemKey)
          }
          perform={(command) => void command()}
          onPlay={() => sceneActions.browse(browseOnPlay(items, queue.key))}
          onClose={onClose}
        />
      )}
      {menus && (
        <>
          <menus.AlbumMenu
            at={album?.at ?? null}
            lead={album ? withStage(album.lead) : undefined}
            isCurrent={() => !!album && shelf.entries.some((entry) => entry.key === album.key)}
            onPlay={() =>
              sceneActions.browse(albumEntry && !albumEntry.current ? albumEntry.key : null)
            }
            onClose={onClose}
          />
          <menus.TrackMenu
            at={track?.at ?? null}
            isCurrent={() => !!track && shelf.rowOf(track.key) !== undefined}
            onClose={onClose}
          />
        </>
      )}
    </>
  );
}
