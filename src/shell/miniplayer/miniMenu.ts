import {
  Add16Regular,
  ArrowUp16Regular,
  Checkmark16Regular,
  CommentText16Regular,
  Delete16Regular,
  Lightbulb16Regular,
  LocalLanguage16Regular,
  MusicNote2Play20Regular,
  Next16Regular,
  Play16Regular,
  Settings16Regular,
  SpeakerBox16Regular,
  Stop16Regular,
  TextFont16Regular,
  TextFontSize16Regular,
  Timer16Regular,
  Translate16Regular,
  type FluentIcon,
} from '@fluentui/react-icons';
import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import type { MiniPage } from '../../host/miniPlayerPrefs.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { Translate } from '../../i18n/translate.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import type { Store } from '../../kit/store.ts';
import type { LyricsDisplay } from '../../lyrics/lyricsDisplay.ts';
import {
  nowPlayingMenuAtom,
  type NowPlayingMenuService,
} from '../../playback/now-playing/nowPlayingMenu.ts';
import {
  outputDevicesAtom,
  outputGroupsOf,
  type OutputDevicesService,
} from '../../playback/outputDevices.ts';
import { currentTrackAtom, playbackOrderAtom } from '../../playback/playback.ts';
import type { PlaybackService } from '../../playback/playbackContract.ts';
import { ORDER_IDS, ORDER_LABEL_KEYS } from '../../playback/playbackOrder.ts';
import { ORDER_KEY_ICONS } from '../../playback/playerIcons.ts';
import { playNextBlockedAtom } from '../../playback/playSequence.ts';
import type { QueueRowCommands } from '../../playback/queue/queueRowCommands.ts';
import { trayMenuCss, trayMenuLookOf } from '../../playback/trayMenuStyle.ts';
import { menuIconOf } from '../trayIcons.ts';
import type { MiniTrackEntries } from './useMiniTrackEntries.ts';

export interface MiniMenuFace {
  readonly menu: Pick<typeof fb.menu, 'popup'>;
  readonly ui: Pick<typeof fb.ui, 'getBounds'>;
}

type MenuItem = Parameters<MiniMenuFace['menu']['popup']>[0][number];

export interface MiniMenuDeps {
  readonly playback: Pick<PlaybackService, 'setOrder' | 'stop'>;
  readonly nowPlaying: Pick<NowPlayingMenuService, 'prepareStop' | 'setStopAfter' | 'close'>;
  readonly devices: Pick<OutputDevicesService, 'refresh' | 'select'>;
  /** 作用于正在播放的这一首的几组项 */
  readonly track: MiniTrackEntries;
  /** 展开后正显示的一页，没有展开时为 null */
  readonly page: MiniPage | null;
  /** 展开到歌词或队列，已经展开时换到那一页 */
  openPage(page: MiniPage): void;
  /** 正显示歌词时，歌词的几项显示设置 */
  readonly lyrics: MiniLyricsOptions | null;
  /** 背景光是否随节拍亮起，与切换它的命令。此刻看不到背景光时为 null */
  readonly glow: { readonly on: boolean; toggle(): void } | null;
  /** 回到完整界面并打开设置页的一处 */
  openSettings(subject: 'mini' | 'lyricsMini'): void;
}

export interface MiniLyricsOptions {
  readonly display: Pick<LyricsDisplay, 'fontSize' | 'showTranslation' | 'showRomanization'>;
  update(patch: Partial<LyricsDisplay>): void;
}

/** 菜单里列出的歌词字号，CSS 像素。设置页里可以调到其他值，那时把它插进来 */
const LYRICS_SIZES = [16, 18, 20, 22, 24, 28, 32];

/** 菜单左上角的位置，页面坐标，CSS 像素 */
interface MenuAnchor {
  readonly x: number;
  readonly y: number;
  /** 菜单在 `y` 下面放不下时改用这个位置，宿主会把菜单翻到它上面 */
  readonly above?: number;
}

/** 菜单一行与一条分隔线的高，CSS 像素，与宿主菜单的样式（`trayMenuStyle.ts`）一致 */
const ROW_HEIGHT = 32;
const SEPARATOR_HEIGHT = 5;
const MENU_PADDING = 8;

const SEPARATOR: MenuItem = { type: 'separator' };

type Item = (id: string, run: () => unknown, look: MenuItem) => MenuItem;

/**
 * 把页面菜单的各项换成宿主菜单的。宿主的菜单没有悬停提示，置灰的原因接在名称后面；一行也只能有一个动作，
 * 命令右侧展开的子菜单另起一行
 */
function hostItems(t: Translate, item: Item, entries: readonly ContextMenuEntry[]): MenuItem[] {
  return entries.flatMap((entry): MenuItem[] => {
    if (entry.kind === 'separator') return [SEPARATOR];
    if (entry.kind === 'status') return [{ label: entry.label, enabled: false }];
    const note = entry.disabled ? (entry.detail ?? entry.reason) : undefined;
    const look: MenuItem = {
      label: note ? t('common.qualified', { name: entry.label, note }) : entry.label,
      iconSvg: entry.icon && menuIconOf(entry.icon.type),
      enabled: !entry.disabled,
    };
    if (entry.kind === 'submenu')
      return [{ id: entry.id, ...look, submenu: hostItems(t, item, entry.items) }];
    return [
      item(entry.id, entry.onSelect, { ...look, checked: entry.checked }),
      ...(entry.branch ? hostItems(t, item, [entry.branch]) : []),
    ];
  });
}

/** 一次弹出的菜单：`item` 登记一项与它的命令，`show` 弹出，各组之间画分隔线，空的一组不画，执行所选的命令后兑现。`onClosed` 在菜单收起时、执行命令之前调用 */
function hostMenu(store: Store, host: MiniMenuFace) {
  const actions = new Map<string, () => unknown>();
  const bounds = settle(() => host.ui.getBounds());
  return {
    item(id: string, run: () => unknown, look: MenuItem): MenuItem {
      actions.set(id, run);
      return { id, ...look };
    },
    async show(groups: MenuItem[][], anchor: MenuAnchor, onClosed?: () => void): Promise<void> {
      const items = groups
        .filter((group) => group.length > 0)
        .flatMap((group, index) => (index > 0 ? [SEPARATOR, ...group] : group));
      const look = trayMenuLookOf(store);
      const ratio = globalThis.devicePixelRatio || 1;
      const window = await bounds;
      const height = items.reduce(
        (sum, { type }) => sum + (type === 'separator' ? SEPARATOR_HEIGHT : ROW_HEIGHT),
        MENU_PADDING,
      );
      const room = globalThis.screen.availHeight - (globalThis.screenY + anchor.y);
      const y = room < height ? (anchor.above ?? anchor.y) : anchor.y;
      const at = window?.success
        ? {
            x: Math.round(window.x + anchor.x * ratio),
            y: Math.round(window.y + y * ratio),
          }
        : undefined;
      const picked = await settle(() =>
        host.menu.popup(items, at, {
          windowModel: 'contentSized',
          backdrop: look.acrylic ? 'acrylic' : 'none',
          backdropDarkMode: look.dark,
          css: trayMenuCss(look),
          cssReplace: true,
        }),
      );
      onClosed?.();
      if (picked) await actions.get(picked)?.();
    },
  };
}

/**
 * 迷你播放器的菜单。窗口比菜单矮，所以由宿主弹出，可以伸到窗口外面；样式与托盘菜单共用一份
 *
 * 菜单打开后内容不再变，输出设备在打开时另读一次，刚插上的设备下一次打开才列出
 */
export async function openMiniMenu(
  store: Store,
  deps: MiniMenuDeps,
  anchor: MenuAnchor,
  onClosed: () => void,
  host: MiniMenuFace = fb,
): Promise<void> {
  const t = store.get(translateAtom);
  const track = store.get(currentTrackAtom);
  deps.devices.refresh();
  const { item, show } = hostMenu(store, host);
  if (track) await deps.nowPlaying.prepareStop(track);
  const { stopAfter } = store.get(nowPlayingMenuAtom);
  const { devices, current } = store.get(outputDevicesAtom);
  const order = store.get(playbackOrderAtom);
  const orderLook = (id: (typeof ORDER_IDS)[number]) => ({
    label: t(ORDER_LABEL_KEYS[id]),
    iconSvg: menuIconOf(ORDER_KEY_ICONS[id]),
  });
  const { page, lyrics, glow } = deps;
  const toggle = (id: string, label: string, icon: FluentIcon, on: boolean, run: () => void) =>
    item(id, run, { label, iconSvg: menuIconOf(on ? Checkmark16Regular : icon), checked: on });
  function lyricsItems({ display, update }: MiniLyricsOptions): MenuItem[] {
    const { fontSize, showTranslation, showRomanization } = display;
    const sizes = [...new Set([...LYRICS_SIZES, fontSize])].sort((a, b) => a - b);
    return [
      toggle('translation', t('lyrics.showTranslation'), Translate16Regular, showTranslation, () =>
        update({ showTranslation: !showTranslation }),
      ),
      toggle(
        'romanization',
        t('lyrics.showRomanization'),
        LocalLanguage16Regular,
        showRomanization,
        () => update({ showRomanization: !showRomanization }),
      ),
      {
        label: t('lyrics.fontSize'),
        iconSvg: menuIconOf(TextFontSize16Regular),
        submenu: sizes.map((size) =>
          item(`size:${size}`, () => update({ fontSize: size }), {
            label: String(size),
            checked: size === fontSize,
          }),
        ),
      },
      item('lyricsSettings', () => deps.openSettings('lyricsMini'), {
        label: t('lyrics.settings'),
        iconSvg: menuIconOf(TextFont16Regular),
      }),
    ];
  }
  const { send, album, artist, station } = deps.track;
  const groups: MenuItem[][] = [
    [
      item('lyrics', () => deps.openPage('lyrics'), {
        label: t('rightCard.page.lyrics'),
        iconSvg: menuIconOf(CommentText16Regular),
        checked: page === 'lyrics',
      }),
      item('queue', () => deps.openPage('queue'), {
        label: t('rightCard.page.queue'),
        iconSvg: menuIconOf(MusicNote2Play20Regular),
        checked: page === 'queue',
      }),
    ],
    lyrics ? lyricsItems(lyrics) : [],
    [
      {
        // 非默认的顺序直接写顺序名，单写「默认」看不出是什么
        ...(order && order !== 'default'
          ? orderLook(order)
          : { label: t('player.orderMenu'), iconSvg: menuIconOf(ORDER_KEY_ICONS.default) }),
        submenu: ORDER_IDS.map((id) =>
          item(`order:${id}`, () => deps.playback.setOrder(id), {
            ...orderLook(id),
            checked: id === order,
          }),
        ),
      },
      {
        label: t('player.outputDevice'),
        iconSvg: menuIconOf(SpeakerBox16Regular),
        enabled: devices.length > 0,
        submenu: outputGroupsOf(devices).flatMap((group, index) => [
          ...(index > 0 ? [SEPARATOR] : []),
          ...group.devices.map((device) =>
            item(
              `device:${devices.indexOf(device)}`,
              () => deps.devices.select(device.outputId, device.deviceId),
              { label: device.name, checked: device === current },
            ),
          ),
        ]),
      },
    ],
    [
      item(
        'stopAfter',
        async () => {
          const now = store.get(currentTrackAtom);
          if (!now) return;
          // 菜单开着时可能已经换曲，按此刻正在播放的一首重新准备
          await deps.nowPlaying.prepareStop(now);
          await deps.nowPlaying.setStopAfter(stopAfter !== true);
        },
        {
          label: t('mini.stopAfter'),
          iconSvg: menuIconOf(stopAfter ? Checkmark16Regular : Timer16Regular),
          checked: stopAfter === true,
          enabled: stopAfter !== null,
        },
      ),
      item('stop', () => deps.playback.stop(), {
        label: t('context.stop'),
        iconSvg: menuIconOf(Stop16Regular),
        enabled: track !== null,
      }),
    ],
    hostItems(t, item, [...send, ...album, ...artist, ...station]),
    [
      ...(glow
        ? [toggle('glow', t('settings.playerSpectrum'), Lightbulb16Regular, glow.on, glow.toggle)]
        : []),
      item('settings', () => deps.openSettings('mini'), {
        label: t('mini.settings'),
        iconSvg: menuIconOf(Settings16Regular),
      }),
    ],
  ];
  await show(groups, anchor, onClosed);
  deps.nowPlaying.close();
}

export interface MiniQueueMenuDeps {
  readonly commands: QueueRowCommands;
  /** 所选的命令经它执行 */
  run(command: () => void): void;
  /** 作用于所选各行的几组项 */
  readonly track: MiniTrackEntries;
}

/** 迷你播放器里队列行的菜单，也由宿主弹出。菜单收起、所选的命令执行后兑现 */
export async function openMiniQueueMenu(
  store: Store,
  { commands, run, track }: MiniQueueMenuDeps,
  anchor: MenuAnchor,
  host: MiniMenuFace = fb,
): Promise<void> {
  const t = store.get(translateAtom);
  const { item, show } = hostMenu(store, host);
  const { play, next, enqueue, moveToTop, remove } = commands;
  const { send, favorite, album, artist, station } = track;
  const groups: MenuItem[][] = [
    [
      item('play', () => play && run(play), {
        label: t('queue.menu.playNow'),
        iconSvg: menuIconOf(Play16Regular),
        enabled: play !== null,
      }),
      ...(moveToTop
        ? [
            item('top', () => run(moveToTop), {
              label: t('queue.menu.moveToTop'),
              iconSvg: menuIconOf(ArrowUp16Regular),
            }),
          ]
        : [
            item('next', () => run(next), {
              label: t('album.playNext'),
              iconSvg: menuIconOf(Next16Regular),
              enabled: !store.get(playNextBlockedAtom),
            }),
            item('enqueue', () => run(enqueue), {
              label: t('album.enqueue'),
              iconSvg: menuIconOf(Add16Regular),
            }),
          ]),
    ],
    hostItems(t, item, [...send, ...favorite]),
    // 「恢复原队列」作用于整个队列，不放在一行的菜单里
    hostItems(t, item, [...album, ...artist, ...station.filter(({ id }) => id !== 'radio-return')]),
    remove
      ? [
          item('remove', () => run(remove), {
            label: t('queue.menu.remove'),
            iconSvg: menuIconOf(Delete16Regular),
          }),
        ]
      : [],
  ];
  await show(groups, anchor);
}
