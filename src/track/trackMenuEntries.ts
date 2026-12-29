import {
  Add16Regular,
  AddSquare16Regular,
  ArrowUndo16Regular,
  Info16Regular,
  Live16Regular,
  Mic16Regular,
  MoreHorizontal16Regular,
  MusicNote216Regular,
  Next16Regular,
  Play16Regular,
  Star16Regular,
  TextBulletListTree16Regular,
  VideoClip16Regular,
  type FluentIcon,
} from '@fluentui/react-icons';
import type { MenuCommand } from 'foo-webview-sdk';
import { createElement, type ReactElement } from 'react';
import type { RatingCommands } from '../host/contextMenu.ts';
import type { MessageKey } from '../i18n/en.ts';
import type { Translate } from '../i18n/translate.ts';
import { AlbumIcon16 } from '../kit/albumIcons.ts';
import type {
  ContextMenuBranch,
  ContextMenuCommand,
  ContextMenuEntry,
  ContextMenuSeparator,
} from '../kit/context-menu/contextMenuItems.ts';
import type { SendTarget } from './trackListActions.ts';
import type { MenuRating } from './trackMenuRating.ts';

/** 各处曲目菜单共用的标准项。页面按显示顺序写这些 id，中间夹本页自己的条目 */
export type TrackActionId =
  | 'play'
  | 'play-mv'
  | 'play-next'
  | 'enqueue'
  | 'create-station'
  | 'send-to'
  | 'go-to-song'
  | 'go-to-album'
  | 'go-to-artist'
  | 'rating'
  | 'properties'
  | 'more-commands';

/** 播放、入队、发送怎么执行：作用对象各处不同（一批路径、列表选区、队列句柄），由页面给 */
export interface TrackMenuHandlers {
  play(): void;
  next(): void;
  enqueue(): void;
  sendToNew(): void;
  sendTo(target: SendTarget): void;
}

/**
 * 「创建电台」与紧跟其后的「恢复原队列」。`run` 答是否已经起播。`reason` 不为 null 时「创建电台」置灰，写明原因；
 * `restore` 为 null 时没有可恢复的队列，不出后一项
 */
export interface TrackStation {
  readonly run: () => Promise<boolean>;
  readonly reason: string | null;
  readonly restore: (() => void) | null;
}

/** 「转到」的一个去处：打不开时 `open` 为 null，此刻已在那里时 `here` 为真 */
export interface GoToTarget {
  readonly name: string;
  readonly open: (() => void) | null;
  readonly here: boolean;
  /** 专辑打不开时写在置灰项上的原因；不给用「媒体库中没有对应的专辑」，在线曲目没有专辑页时要换 */
  readonly unavailable?: MessageKey;
}

/** 「转到」一组：所点那一首的单曲页、专辑与各位艺人，艺人按标签顺序 */
export interface TrackMenuGoTo {
  /** 没有单曲页的（MV、网络流）不给 */
  readonly song?: GoToTarget | null;
  readonly album: GoToTarget | null;
  readonly artists: readonly GoToTarget[];
}

/** 标准项按它现算 */
export interface TrackActionContext {
  readonly t: Translate;
  /** 作用对象已到手、可以执行；否则播放、入队与发送置灰 */
  readonly usable: boolean;
  /** 作用于多首：播放写「播放所选」，「转到」注明去的是右键的那一首 */
  readonly multiple: boolean;
  /** 播放顺序是随机类，「下一首播放」置灰（`playNextBlockedAtom`） */
  readonly playNextBlocked: boolean;
  readonly targets: readonly SendTarget[];
  readonly handlers: TrackMenuHandlers;
  /** 打开「更多播放列表…」的对话框，从全部目标里选 */
  readonly sendToMore: () => void;
  readonly goTo: TrackMenuGoTo | null;
  readonly rating: ContextMenuBranch | null;
  /** 宿主树里认出的「属性」；认不出为 null，这一项置灰 */
  readonly properties: (() => void) | null;
  /** 「更多命令」子菜单的内容，为空就不出这一项 */
  readonly more: readonly ContextMenuEntry[];
  /** 以右键的那一首开电台；作用于多首或开不了时为 null，这一项不出 */
  readonly station?: TrackStation | null;
  /** 播放右键的那一首的 MV；作用于多首或它没有 MV 时为 null，这一项不出 */
  readonly playMv?: (() => void) | null;
}

/** 一条标准命令：文字、图标、可用与否和执行都按菜单此刻的上下文算 */
interface TrackCommandAction {
  readonly icon: FluentIcon;
  label(context: TrackActionContext): string;
  enabled(context: TrackActionContext): boolean;
  run(context: TrackActionContext): void;
  /** 为真时整项不出 */
  hidden?(context: TrackActionContext): boolean;
  /** 置灰时的说明 */
  reason?(context: TrackActionContext): string | undefined;
  detail?(context: TrackActionContext): string | undefined;
}

type TrackCommandId =
  'play' | 'play-mv' | 'play-next' | 'enqueue' | 'go-to-song' | 'go-to-album' | 'properties';

const COMMANDS: Readonly<Record<TrackCommandId, TrackCommandAction>> = {
  play: {
    icon: Play16Regular,
    label: ({ t, multiple }) => t(multiple ? 'context.playSelected' : 'album.play'),
    enabled: ({ usable }) => usable,
    run: ({ handlers }) => handlers.play(),
  },
  'play-mv': {
    icon: VideoClip16Regular,
    label: ({ t }) => t('online.playMv'),
    enabled: ({ usable }) => usable,
    run: ({ playMv }) => playMv?.(),
    hidden: ({ playMv }) => !playMv,
  },
  'play-next': {
    icon: Next16Regular,
    label: ({ t }) => t('album.playNext'),
    enabled: ({ usable, playNextBlocked }) => usable && !playNextBlocked,
    run: ({ handlers }) => handlers.next(),
    reason: ({ t, playNextBlocked }) =>
      playNextBlocked ? t('context.playNextShuffled') : undefined,
  },
  enqueue: {
    icon: Add16Regular,
    label: ({ t }) => t('album.enqueue'),
    enabled: ({ usable }) => usable,
    run: ({ handlers }) => handlers.enqueue(),
  },
  'go-to-song': {
    icon: MusicNote216Regular,
    label: ({ t }) => t('trackMenu.goToSong'),
    enabled: ({ goTo }) => !!goTo?.song?.open,
    run: ({ goTo }) => goTo?.song?.open?.(),
    hidden: ({ goTo }) => !goTo?.song || goTo.song.here,
    detail: ({ t, multiple }) => (multiple ? t('trackMenu.clickedTrack') : undefined),
  },
  'go-to-album': {
    icon: AlbumIcon16,
    label: ({ t }) => t('trackMenu.goToAlbum'),
    enabled: ({ goTo }) => !!goTo?.album?.open,
    run: ({ goTo }) => goTo?.album?.open?.(),
    hidden: ({ goTo }) => !goTo?.album || goTo.album.here,
    reason: ({ t, goTo }) =>
      goTo?.album?.open ? undefined : t(goTo?.album?.unavailable ?? 'context.albumUnavailable'),
    detail: ({ t, multiple }) => (multiple ? t('trackMenu.clickedTrack') : undefined),
  },
  properties: {
    icon: Info16Regular,
    label: ({ t }) => t('trackMenu.properties'),
    enabled: ({ properties }) => !!properties,
    run: ({ properties }) => properties?.(),
  },
};

function commandEntry(id: TrackCommandId, context: TrackActionContext): ContextMenuCommand {
  const action = COMMANDS[id];
  return {
    kind: 'command',
    id,
    label: action.label(context),
    icon: createElement(action.icon),
    disabled: !action.enabled(context),
    reason: action.reason?.(context),
    detail: action.detail?.(context),
    onSelect: () => action.run(context),
  };
}

/** 「发送到」菜单里最多列出的目标列表数 */
export const SEND_TO_LIMIT = 20;

/**
 * 「发送到」的各项，各处的「发送到」菜单都用这一份：新播放列表在前，其后按宿主的顺序列出目标列表，
 * 锁定的置灰并写原因。目标超过 `SEND_TO_LIMIT` 张时只列前面这些，末尾是「更多播放列表…」，选它调 `more`
 */
export function sendToItems(
  t: Translate,
  targets: readonly SendTarget[],
  handlers: Pick<TrackMenuHandlers, 'sendTo' | 'sendToNew'>,
  more: () => void,
): ContextMenuEntry[] {
  const overflow = targets.length > SEND_TO_LIMIT;
  return [
    {
      kind: 'command',
      id: 'send-to-new',
      label: t('album.sendToNew'),
      icon: createElement(AddSquare16Regular),
      onSelect: () => handlers.sendToNew(),
    },
    ...(targets.length > 0 ? [{ kind: 'separator' as const, id: 'targets-divider' }] : []),
    ...targets.slice(0, SEND_TO_LIMIT).map((target): ContextMenuCommand => ({
      kind: 'command',
      id: `send:${target.guid}`,
      label: target.name,
      disabled: target.locked,
      detail: target.locked ? t('context.locked') : undefined,
      reason: target.locked ? t('playlist.lockedReason') : undefined,
      onSelect: () => handlers.sendTo(target),
    })),
    ...(overflow
      ? [
          { kind: 'separator' as const, id: 'more-divider' },
          {
            kind: 'command' as const,
            id: 'send-to-more',
            label: t('context.sendToMore'),
            onSelect: more,
          },
        ]
      : []),
  ];
}

function sendToEntry({
  t,
  usable,
  targets,
  handlers,
  sendToMore,
}: TrackActionContext): ContextMenuBranch {
  return {
    kind: 'submenu',
    id: 'send-to',
    label: t('album.sendTo'),
    icon: createElement(TextBulletListTree16Regular),
    disabled: !usable,
    items: sendToItems(t, targets, handlers, sendToMore),
  };
}

/**
 * 「转到艺人」：一位是单项，已在他的页面上就不出；两位起收成子菜单，按标签顺序逐位列出，打不开的置灰，
 * 已在那里的标「当前」
 */
function goToArtistEntries({ t, goTo, multiple }: TrackActionContext): ContextMenuEntry[] {
  const artists = goTo?.artists ?? [];
  const detail = multiple ? t('trackMenu.clickedTrack') : undefined;
  const [only] = artists;
  if (artists.length === 1 && only) {
    if (only.here) return [];
    return [
      {
        kind: 'command',
        id: 'go-to-artist',
        label: t('trackMenu.goToArtist'),
        icon: createElement(Mic16Regular),
        disabled: !only.open,
        reason: only.open ? undefined : t('trackMenu.noArtistPage'),
        detail,
        onSelect: () => only.open?.(),
      },
    ];
  }
  if (artists.length === 0) return [];
  return [
    {
      kind: 'submenu',
      id: 'go-to-artist',
      label: t('trackMenu.goToArtist'),
      icon: createElement(Mic16Regular),
      detail,
      items: artists.map((artist, index): ContextMenuCommand => ({
        kind: 'command',
        id: `go-to-artist:${index}`,
        label: artist.name,
        disabled: !artist.open,
        reason: artist.open ? undefined : t('trackMenu.noArtistPage'),
        badge: artist.here ? t('trackMenu.currentPlace') : undefined,
        onSelect: () => artist.open?.(),
      })),
    },
  ];
}

function actionEntries(id: TrackActionId, context: TrackActionContext): ContextMenuEntry[] {
  switch (id) {
    case 'send-to':
      return [sendToEntry(context)];
    case 'go-to-artist':
      return goToArtistEntries(context);
    case 'rating':
      return context.rating ? [context.rating] : [];
    case 'create-station': {
      const { station, multiple, t } = context;
      return station && !multiple
        ? [
            {
              kind: 'command',
              id: 'create-station',
              label: t('home.createStation'),
              icon: createElement(Live16Regular),
              disabled: station.reason !== null,
              reason: station.reason ?? undefined,
              onSelect: () => void station.run(),
            },
            ...(station.restore
              ? [
                  {
                    kind: 'command' as const,
                    id: 'radio-return',
                    label: t('home.radioReturn'),
                    icon: createElement(ArrowUndo16Regular),
                    onSelect: station.restore,
                  },
                ]
              : []),
          ]
        : [];
    }
    case 'more-commands':
      return context.more.length
        ? [
            {
              kind: 'submenu',
              id: 'more-commands',
              label: context.t('album.moreCommands'),
              icon: createElement(MoreHorizontal16Regular),
              items: context.more,
            },
          ]
        : [];
    case 'play':
    case 'play-mv':
    case 'play-next':
    case 'enqueue':
    case 'go-to-song':
    case 'go-to-album':
    case 'properties':
    default:
      return COMMANDS[id].hidden?.(context) ? [] : [commandEntry(id, context)];
  }
}

/** 改写一条标准命令的文字、图标或可用与否；执行与作用对象不变 */
export interface TrackActionPatch {
  readonly action: 'play' | 'play-next' | 'enqueue';
  readonly label?: string;
  readonly icon?: ReactElement;
  readonly disabled?: boolean;
  readonly reason?: string;
}

/** 曲目菜单的一项：标准项的 id、改写过的标准命令，或本页自己的条目 */
export type TrackMenuItem = TrackActionId | TrackActionPatch | ContextMenuEntry;

/** 把页面写的项展开成菜单条目；分隔线由页面写，相邻、首尾的多余分隔线由菜单外壳压掉 */
export function trackMenuEntries(
  items: readonly TrackMenuItem[],
  context: TrackActionContext,
): ContextMenuEntry[] {
  return items.flatMap((item): ContextMenuEntry[] => {
    if (typeof item === 'string') return actionEntries(item, context);
    if ('action' in item) {
      const { action, ...change } = item;
      return [{ ...commandEntry(action, context), ...change }];
    }
    return [item];
  });
}

export function divider(id: string): ContextMenuSeparator {
  return { kind: 'separator', id };
}

/** 曲目菜单各组的内容。先后与组间的分隔线由 `arrangeTrackMenu` 定，没有内容的组不给 */
export interface TrackMenuGroups {
  /** 菜单所在界面的命令，不作用于曲目；还有打开作用对象自己的页面 */
  readonly lead?: readonly TrackMenuItem[];
  /** 起播、入队、播放 MV 与创建电台 */
  readonly play: readonly TrackMenuItem[];
  /** 收藏、下载、发送到与评分 */
  readonly keep?: readonly TrackMenuItem[];
  /** 正在播放的曲目独有的音质与停止 */
  readonly playing?: readonly TrackMenuItem[];
  /** 转到单曲、专辑与艺人 */
  readonly goTo?: readonly TrackMenuItem[];
  /** 本页对作用对象的命令，如筛选与移除 */
  readonly page?: readonly TrackMenuItem[];
  /** 复制、属性与宿主的命令 */
  readonly info?: readonly TrackMenuItem[];
}

const GROUP_ORDER = ['lead', 'play', 'keep', 'playing', 'goTo', 'page', 'info'] as const;

/** 转到一组的标准项 */
export const GO_TO_ITEMS = ['go-to-song', 'go-to-album', 'go-to-artist'] as const;

/** 各处曲目与专辑菜单统一的分组顺序；首尾与空组留下的分隔线由菜单外壳去掉 */
export function arrangeTrackMenu(groups: TrackMenuGroups): TrackMenuItem[] {
  return GROUP_ORDER.flatMap((name) => [...(groups[name] ?? []), divider(`${name}-divider`)]);
}

/**
 * 评分子菜单。`current` 为 null 时写「评分未知」，`'mixed'` 写「评分不同」，0 写「未评分」；点一档写入，
 * 点此刻已勾的那一档不重复写。`available` 是能选的几档，`clear` 为假时清除置灰
 */
export function trackRatingEntries(
  t: Translate,
  current: MenuRating,
  rate: (value: number) => void,
  disabled: boolean,
  available: readonly number[] = [1, 2, 3, 4, 5],
  clear = true,
): ContextMenuBranch {
  return {
    kind: 'submenu',
    id: 'rating',
    label: t('trackMenu.rating'),
    icon: createElement(Star16Regular),
    disabled,
    items: [
      ...(current === null || current === 'mixed'
        ? [
            {
              kind: 'status' as const,
              id: 'rating-state',
              label: t(current === 'mixed' ? 'context.ratingMixed' : 'context.ratingUnknown'),
            },
          ]
        : current === 0
          ? [{ kind: 'status' as const, id: 'rating-state', label: t('context.ratingUnset') }]
          : []),
      ...available.map((value): ContextMenuCommand => ({
        kind: 'command',
        id: `rating:${value}`,
        data: { 'data-rating': value },
        label: t(value === 1 ? 'trackMenu.ratingOne' : 'trackMenu.ratingStars', { count: value }),
        check: 'radio',
        checked: current === value,
        disabled,
        onSelect: () => {
          if (current !== value) rate(value);
        },
      })),
      { kind: 'separator', id: 'rating-divider' },
      {
        kind: 'command',
        id: 'rating:0',
        data: { 'data-rating': 0 },
        label: t('context.clearRating'),
        disabled: disabled || !clear || current === 0,
        onSelect: () => rate(0),
      },
    ],
  };
}

/**
 * 按宿主树里认出的评分子菜单出评分项：勾宿主此刻的那一档，点一档交回树里对应的命令与它的值（清除是 0）
 * 认不出评分子菜单时整项置灰
 */
export function hostRatingEntry(
  t: Translate,
  rating: RatingCommands | null,
  rate: (node: MenuCommand, value: number) => void,
): ContextMenuBranch {
  return trackRatingEntries(
    t,
    rating?.current ?? null,
    (value) => {
      const node =
        value === 0 ? rating?.clear : rating?.values.find((entry) => entry.value === value)?.node;
      if (node) rate(node, value);
    },
    !rating,
    rating?.values.map((entry) => entry.value),
    !!rating?.clear,
  );
}
