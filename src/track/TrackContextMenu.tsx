import { Bug16Regular, Copy16Regular, TagAdd16Regular } from '@fluentui/react-icons';
import type { MenuCommand, Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync } from 'jotai/react';
import { createElement, useMemo } from 'react';
import { settle } from '../host/hostCall.ts';
import { batchAbilities } from '../host/trackOrigin.ts';
import { knownCommandsOf, type ContextTree } from '../host/contextMenu.ts';
import type { Album, TrackAlbumFields } from '../host/libraryContract.ts';
import { contextExtensionEntries, type CoveredCommand } from '../host/contextMenuEntries.ts';
import { translateAtom } from '../i18n/locale.ts';
import { ContextMenu, type ContextMenuProps } from '../kit/context-menu/ContextMenu.tsx';
import { openedWithShift } from '../kit/menuShift.ts';
import { useService } from '../kit/useService.ts';
import type { ContextMenuBranch } from '../kit/context-menu/contextMenuItems.ts';
import { MENU_SURFACE_MOTION } from '../motion/MenuMotion.tsx';
import { onlineTracksAtom } from '../playback/onlineTracks.ts';
import { playNextBlockedAtom } from '../playback/playSequence.ts';
import { trackSeed } from '../playback/radioSeed.ts';
import { albumInfoEntryKey } from './albumInfoEntry.ts';
import type { SendTarget } from './trackListActions.ts';
import type { ObjectRef } from '../nav/objectRef.ts';
import type { LinkableTrack } from './trackLinks.ts';
import {
  arrangeTrackMenu,
  divider,
  trackMenuEntries,
  type TrackMenuGroups,
  type TrackMenuHandlers,
  type TrackMenuItem,
} from './trackMenuEntries.ts';
import { useCreateStation } from './useCreateStation.ts';
import { usePlayTrackMv } from './usePlayTrackMv.ts';
import { useTrackGoTo } from './useTrackGoTo.ts';
import { useSendToMore } from './SendToMenu.tsx';

export interface TrackContextMenuProps extends Pick<
  ContextMenuProps,
  'at' | 'targetKey' | 'title' | 'subtitle' | 'surfaceAttributes' | 'isCurrent' | 'modal'
> {
  /** 各组的项：标准项写 id，本页的项直接写条目。最后一组由本菜单自己出：复制标题、补全信息、属性与更多命令 */
  readonly groups: Omit<TrackMenuGroups, 'info'>;
  /** 作用对象已到手、可以执行；否则播放、入队与发送置灰 */
  readonly usable: boolean;
  /** 作用于多首 */
  readonly multiple?: boolean;
  /** 「发送到」子菜单列出的播放列表 */
  readonly targets: readonly SendTarget[];
  readonly handlers: TrackMenuHandlers;
  /** 「转到专辑」「转到艺人」「创建电台」与「播放 MV」作用于这一首：右键点的那一首，多选时也是它 */
  readonly anchor?: (LinkableTrack & Partial<Pick<Track, 'title' | 'duration'>>) | null;
  /** 「补全专辑信息」作用的曲目，取它们所在的专辑；缺省是 `anchor` 那一首。作用对象本身是专辑时直接给 `albums` */
  readonly tracks?: readonly TrackAlbumFields[];
  readonly albums?: readonly Album[];
  /** 跳转前所在表面要做的事，如离开迷你模式 */
  readonly beforeGoTo?: (ref: ObjectRef) => void;
  /** 项里有「评分」时必给 */
  readonly rating?: ContextMenuBranch;
  /** 「更多命令」里宿主自己的评分各档是否置灰，交给本菜单的评分代办；缺省按评分项可用与否 */
  readonly ratingCovers?: boolean;
  /** 宿主对作用对象的上下文命令树：「属性」与「更多命令」都出自它 */
  readonly tree: ContextTree;
  /** 执行树里的一条命令，目标是生成这棵树时的作用对象 */
  readonly runCommand: (node: MenuCommand) => void;
  /** 作用对象过了建树的条数上限：「更多命令」只写明超了上限 */
  readonly treeLimited?: boolean;
  /** 读树失败时「更多命令」里的重试；不给就只报失败 */
  readonly retryTree?: () => void;
  /** 本页自己的项已经代办的宿主命令，在「更多命令」里置灰 */
  readonly covered?: readonly CoveredCommand[];
  /**
   * 作用对象的路径与显示标题，同序。给了就按来源收窄：一批里有不进媒体库的曲目（在线曲目）时，不出发送；
   * 不交给宿主命令时不出评分，并补一项「复制标题」。媒体库的菜单不必给，库里没有在线曲目。「转到」照出：
   * 在线曲目去的是在线的专辑与艺人
   */
  readonly objects?: {
    readonly paths: readonly string[];
    readonly titles: readonly string[];
    /** 发送走播放列表之间的复制，在线曲目也能发，不按来源去掉「发送到」 */
    readonly keepSend?: boolean;
  };
  /**
   * 作用对象的诊断文字，供问题反馈。给了且菜单是按着 Shift 用鼠标右键打开的，末尾多一项「复制诊断信息」，
   * 选中后把文字写进剪贴板
   */
  readonly diagnose?: () => Promise<string>;
  readonly onClose: () => void;
}

/** 按来源收窄时去掉的项，按项的 id 认：标准项与页面自写的同名项一样处理 */
const LIBRARY_ACTIONS = new Set(['send-to']);
const HOST_RECORDS = new Set(['rating']);

function itemId(item: TrackMenuItem): string | null {
  if (typeof item === 'string') return item;
  return 'id' in item ? item.id : null;
}

/**
 * 曲目右键菜单：标题与副标题由页面按自己的作用对象写；播放、入队、发送、转到、评分按 id 出标准项，
 * 本页独有的项写在各组里。「补全专辑信息」、属性与宿主的「更多命令」固定在最后
 */
export function TrackContextMenu(props: TrackContextMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const playNextBlocked = useAtomValueRawSync(playNextBlockedAtom);
  const { tree, runCommand, rating, diagnose } = props;
  const goTo = useTrackGoTo(props.anchor ?? null, props.beforeGoTo);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const station = useCreateStation(props.multiple ? null : trackSeed(props.anchor, online));
  const playMv = usePlayTrackMv(props.multiple ? null : props.anchor);
  const openSendTo = useSendToMore();
  const albumInfo = useService(albumInfoEntryKey);
  // 打开时读一次：菜单开着时重新渲染，离那次右键已经过去很久
  const withShift = useMemo(() => props.at !== null && openedWithShift(), [props.at]);
  const known = knownCommandsOf(tree);
  const properties = known.properties;
  const covers = props.ratingCovers ?? (!!rating && !rating.disabled);
  const more = contextExtensionEntries(t, tree, runCommand, props.treeLimited, props.retryTree, [
    { command: properties, label: t('trackMenu.properties') },
    ...(covers
      ? [
          ...(known.rating?.values.map(({ node }) => ({
            command: node,
            label: t('trackMenu.rating'),
          })) ?? []),
          { command: known.rating?.clear ?? null, label: t('trackMenu.ratingClear') },
        ]
      : []),
    ...(props.covered ?? []),
  ]);
  const abilities = props.objects ? batchAbilities(props.objects.paths) : null;
  const titles = props.objects?.titles ?? [];
  const shown = (item: TrackMenuItem) => {
    const id = itemId(item);
    if (!abilities || id === null) return true;
    if (!abilities.libraryActions && !props.objects?.keepSend && LIBRARY_ACTIONS.has(id))
      return false;
    return abilities.hostCommands || !HOST_RECORDS.has(id);
  };
  const copy: TrackMenuItem[] =
    abilities && !abilities.hostCommands && titles.length
      ? [
          {
            kind: 'command',
            id: 'copy-title',
            label: t('online.copyTitle'),
            icon: createElement(Copy16Regular),
            onSelect: () => void settle(() => fb.clipboard.write(titles.join('\n'))),
          },
        ]
      : [];
  const incomplete =
    props.at === null
      ? []
      : (props.albums ?? albumInfo.albumsOf(props.tracks ?? (props.anchor ? [props.anchor] : [])));
  const fill: TrackMenuItem[] = incomplete.length
    ? [
        {
          kind: 'command',
          id: 'album-info',
          label: t('albumInfo.title'),
          icon: createElement(TagAdd16Regular),
          onSelect: () => albumInfo.open(incomplete),
        },
      ]
    : [];
  const diagnostics: TrackMenuItem[] =
    withShift && diagnose
      ? [
          divider('diagnostics-divider'),
          {
            kind: 'command',
            id: 'copy-diagnostics',
            label: t('context.copyDiagnostics'),
            icon: createElement(Bug16Regular),
            onSelect: () => void diagnose().then((text) => settle(() => fb.clipboard.write(text))),
          },
        ]
      : [];
  const arranged = arrangeTrackMenu({
    ...props.groups,
    info: [...copy, ...fill, 'properties', 'more-commands', ...diagnostics],
  }).filter(shown);
  const items = trackMenuEntries(arranged, {
    t,
    usable: props.usable,
    multiple: props.multiple ?? false,
    playNextBlocked,
    targets: props.targets,
    handlers: props.handlers,
    sendToMore: () => openSendTo(props.targets, props.handlers.sendTo),
    goTo,
    rating: rating ?? null,
    properties: properties ? () => runCommand(properties) : null,
    more,
    station,
    playMv,
  });
  return (
    <ContextMenu
      at={props.at}
      targetKey={props.targetKey}
      title={props.title}
      subtitle={props.subtitle}
      surfaceAttributes={props.surfaceAttributes}
      modal={props.modal}
      isCurrent={props.isCurrent}
      items={items}
      backLabel={t('context.back')}
      surfaceMotion={MENU_SURFACE_MOTION}
      onClose={props.onClose}
    />
  );
}
