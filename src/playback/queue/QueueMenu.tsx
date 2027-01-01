import {
  ArrowUp16Regular,
  Crop16Regular,
  Delete16Regular,
  Play16Regular,
  TextBulletListTree16Regular,
} from '@fluentui/react-icons';
import type { MenuCommand } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { knownCommandsOf } from '../../host/contextMenu.ts';
import { keyHint } from '../../nav/commandRegistry.ts';
import { QUEUE_KEYS } from '../../nav/queueKeys.ts';
import { TrackContextMenu } from '../../track/TrackContextMenu.tsx';
import { trackDiagnosis } from '../../covers/coverDiagnosis.ts';
import {
  GO_TO_ITEMS,
  hostRatingEntry,
  sendToItems,
  type TrackMenuHandlers,
  type TrackMenuItem,
} from '../../track/trackMenuEntries.ts';
import { useService } from '../../kit/useService.ts';
import { queueKey } from './queueServices.ts';
import { newListName, queueRowCommands } from './queueRowCommands.ts';
import { displayOf } from '../../track/displayTrack.ts';
import { onlineTracksAtom } from '../onlineTracks.ts';
import { sourcePlaylistAtom } from '../playbackSource.ts';
import { MENU_PATHS_LIMIT, queueMenuAtom } from './queueMenu.ts';
import { queueViewAtom } from './queueState.ts';
import { upListAtom } from './upNext.ts';
import type { RowPoint } from './QueueRow.tsx';
import type { QueueListRow } from './useQueueList.ts';
import { ratingsKey } from '../../track/trackRatings.ts';
import { useSendToMore } from '../../track/SendToMenu.tsx';
import { useOnlineTrackEntries } from '../../track/useOnlineTrackEntries.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

interface CurrentMenuRow extends Omit<QueueListRow, 'kind'> {
  readonly kind: 'current';
}

export interface QueueMenuTarget {
  readonly at: RowPoint;
  /** 作用于哪几行，同在一段、按列表顺序；第一行是右键落在的那一行 */
  readonly rows: readonly (QueueListRow | CurrentMenuRow)[];
  readonly anchor: QueueListRow | CurrentMenuRow;
  readonly play?: () => void;
  /** 菜单头的副标题，省略时写所在的一段与艺人 */
  readonly subtitle?: string;
}

export interface QueueMenuProps {
  readonly target: QueueMenuTarget | null;
  /** 这几行还在列表里：队列在别处变了、行没了，菜单关掉 */
  isCurrent(): boolean;
  /** 菜单里的命令都经这里跑：失败时队列页出提示 */
  perform(command: () => Promise<boolean>): void;
  /** 「立即播放」之前调：换过去之后队列页把当前卡置顶 */
  onPlay?(): void;
  /** 使用方自己的一组命令，排在最上面，与曲目命令之间有分隔线 */
  readonly lead?: readonly ContextMenuEntry[];
  onClose(): void;
}

/**
 * 队列行的两份菜单，分组与各处的曲目菜单同一套。「队列」段：立即播放、移到队首，已在队列里的不出「加入队列」；
 * 本页命令是从队列移除、移除其他队列项，都只改队列，不碰播放列表。「接下来」段：立即播放、下一首播放、加入队列；
 * 来自播放序列时有「从队列移除」，从播放序列里删掉，没有「移除其他队列项」
 */
export function QueueMenu({
  target,
  isCurrent,
  perform,
  onPlay,
  lead = [],
  onClose,
}: QueueMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const menu = useAtomValueRawSync(queueMenuAtom);
  const head = useAtomValueRawSync(queueViewAtom).entries[0]?.key ?? null;
  const upNext = useAtomValueRawSync(upListAtom);
  const playingList = useAtomValueRawSync(sourcePlaylistAtom);
  const ratings = useService(ratingsKey);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const services = useService(queueKey);
  const openSendTo = useSendToMore();
  const onlineEntries = useOnlineTrackEntries(target?.rows.map((row) => row.track) ?? []);
  if (!target) return null;
  const { rows, anchor } = target;
  const queued = anchor.kind === 'queued';
  const single = rows.length === 1;
  // 菜单头、发送到新列表的名字与复制的标题都照行上写的：在线曲目套上展示信息
  const shown = rows.map((row) => displayOf(row.track, online, t));
  const anchorShown = displayOf(anchor.track, online, t);
  const tracks = shown.map((item) => item.track);
  const commands = queueRowCommands({ target, tracks, services, upNext, head, perform, onPlay });
  const known = knownCommandsOf(menu.tree);
  const run = (node: MenuCommand) => perform(() => services.menu.run(node));
  const handlers: TrackMenuHandlers = {
    play: () => commands.play?.(),
    next: commands.next,
    enqueue: commands.enqueue,
    sendToNew: () => perform(() => services.menu.sendToNew(newListName(t, shown))),
    sendTo: (entry) => perform(() => services.menu.sendTo(entry.guid)),
  };
  const playNow: ContextMenuEntry = {
    kind: 'command',
    id: 'play-now',
    label: t('queue.menu.playNow'),
    icon: <Play16Regular />,
    keys: keyHint(QUEUE_KEYS.play),
    disabled: !commands.play,
    onSelect: handlers.play,
  };
  const playing: TrackMenuItem[] = commands.moveToTop
    ? [
        playNow,
        {
          kind: 'command',
          id: 'move-to-top',
          label: t('queue.menu.moveToTop'),
          icon: <ArrowUp16Regular />,
          disabled: anchor.number === 1 && single,
          onSelect: commands.moveToTop,
        },
        'play-mv',
        'create-station',
      ]
    : [playNow, 'play-next', 'enqueue', 'play-mv', 'create-station'];

  // 之前、正在播放与接下来几段的行来自起播的那张列表，「发送到」不列它。插播队列与回看的行可能来自别处，照常列出
  const inSequence =
    anchor.kind === 'upnext' || anchor.kind === 'earlier' || anchor.kind === 'current';
  const targets = inSequence
    ? menu.targets.filter((entry) => entry.guid !== playingList)
    : menu.targets;
  const sending: ContextMenuEntry = {
    kind: 'submenu',
    id: 'send-to',
    label: t('album.sendTo'),
    icon: <TextBulletListTree16Regular />,
    items: sendToItems(t, targets, handlers, () => openSendTo(targets, handlers.sendTo)),
  };

  const rating = hostRatingEntry(t, known.rating, (command, value) =>
    perform(async () => {
      const done = await services.menu.run(command);
      if (done) ratings.assume(tracks, value);
      return done;
    }),
  );

  const removing: ContextMenuEntry[] = commands.remove
    ? [
        {
          kind: 'command',
          id: 'remove',
          label: t('queue.menu.remove'),
          icon: <Delete16Regular />,
          keys: keyHint(QUEUE_KEYS.remove),
          onSelect: commands.remove,
        },
      ]
    : [];
  if (queued)
    removing.push({
      kind: 'command',
      id: 'keep-only',
      label: t('queue.menu.keepOnly'),
      icon: <Crop16Regular />,
      disabled: !single,
      onSelect: () => perform(() => services.actions.keepOnly(anchor.key)),
    });

  const artist = anchorShown.track.artist;
  const subtitle = queued
    ? t('queue.menu.queuedAt', { index: anchor.number, artist })
    : anchor.kind === 'review' || anchor.kind === 'current'
      ? `${t(anchor.kind === 'current' ? 'rightCard.following' : 'queue.review.title')}${FACT_GAP}${artist}`
      : anchor.kind === 'earlier'
        ? t('queue.menu.earlierAt', { artist })
        : upNext.whole
          ? `${t('queue.whole')}${FACT_GAP}${artist}`
          : t('queue.menu.upNextAt', { artist });
  return (
    <TrackContextMenu
      at={target.at}
      isCurrent={isCurrent}
      objects={{
        paths: tracks.map((track) => track.path),
        titles: shown.map((item) => item.title),
      }}
      surfaceAttributes={{ 'data-queue-menu': anchor.kind }}
      targetKey={JSON.stringify(rows.map((row) => row.key))}
      title={
        single
          ? anchorShown.title
          : t(plural(rows.length, 'queue.menu.selectedOne', 'queue.menu.selected'), {
              count: rows.length,
            })
      }
      subtitle={single ? (target.subtitle ?? subtitle) : undefined}
      groups={{
        lead,
        play: playing,
        keep: [...onlineEntries, sending, 'rating'],
        goTo: GO_TO_ITEMS,
        page: removing,
      }}
      usable
      tracks={tracks}
      targets={targets}
      handlers={handlers}
      anchor={anchor.track}
      diagnose={() => trackDiagnosis(anchor.track)}
      rating={rating}
      ratingCovers
      tree={menu.tree}
      runCommand={run}
      treeLimited={menu.limited && rows.length > MENU_PATHS_LIMIT}
      retryTree={() => void services.menu.retry()}
      onClose={onClose}
    />
  );
}
