import { describe, expect, it } from 'vitest';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import { ORDER_IDS } from '../../../src/playback/playbackOrder.ts';
import {
  buildTrayMenu,
  TRAY_IDS,
  TRAY_TOOLTIP_MAX,
  trayMenuConfig,
  trayTooltipOf,
  truncateForTooltip,
  type TrayIconName,
} from '../../../src/playback/trayMenu.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

const t = createTranslate(zhCN, {});
const icon = (name: TrayIconName) => ({ viewBox: '0 0 24 24', content: `<path d="${name}"/>` });

const CLOSED = { open: false, locked: false };

describe('buildTrayMenu', () => {
  it('三区：歌曲卡留空给宿主补；播放键与静音走宿主原生路由；下区分三组，显示主窗口与退出是原生项', () => {
    const { top, playback, bottom } = buildTrayMenu({
      t,
      icon,
      volumeScale: 'db',
      mini: false,
      desktopLyrics: CLOSED,
    });
    expect(top).toEqual([{ id: TRAY_IDS.nowPlaying, type: 'nowplaying', label: '未在播放' }]);
    expect(playback.map((item) => item.playbackAction ?? item.bind)).toEqual([
      'previous',
      'play-pause',
      'next',
      'toggle-mute',
      'volume',
    ]);
    expect(bottom.map((item) => item.id ?? item.type)).toEqual([
      'order',
      'desktopLyrics',
      'desktopLyricsLock',
      'separator',
      '_sys_show',
      'miniPlayer',
      'separator',
      '_sys_exit',
    ]);
  });

  it('在线曲目的歌曲卡由主题给曲名、艺人与封面；空串的字段不下发，宿主照常补', () => {
    const top = (nowPlaying: { title: string; subtitle: string; cover: string } | null) =>
      buildTrayMenu({ t, icon, volumeScale: 'db', mini: false, desktopLyrics: CLOSED, nowPlaying })
        .top;
    expect(
      top({
        title: '曲名',
        subtitle: '艺人',
        cover: 'https://p1.music.126.net/a.jpg?param=128y128',
      }),
    ).toEqual([
      {
        id: TRAY_IDS.nowPlaying,
        type: 'nowplaying',
        label: '未在播放',
        title: '曲名',
        subtitle: '艺人',
        cover: 'https://p1.music.126.net/a.jpg?param=128y128',
      },
    ]);
    expect(top({ title: '未知曲目', subtitle: '', cover: '' })).toEqual([
      { id: TRAY_IDS.nowPlaying, type: 'nowplaying', label: '未在播放', title: '未知曲目' },
    ]);
    expect(top(null)).toEqual([{ id: TRAY_IDS.nowPlaying, type: 'nowplaying', label: '未在播放' }]);
  });

  it('播放键按宿主此刻的播放状态写「播放」或「暂停」', () => {
    const [, playPause] = buildTrayMenu({
      t,
      icon,
      volumeScale: 'db',
      mini: false,
      desktopLyrics: CLOSED,
    }).playback;
    expect(playPause).toMatchObject({
      label: '播放',
      iconSvg: icon('play'),
      playbackAction: 'play-pause',
      hostState: 'playback',
      states: { playing: { label: '暂停', iconSvg: icon('pause') } },
    });
  });

  it('静音键按宿主此刻是否静音写「静音」或「取消静音」', () => {
    const mute = buildTrayMenu({
      t,
      icon,
      volumeScale: 'db',
      mini: false,
      desktopLyrics: CLOSED,
    }).playback.find((item) => item.id === TRAY_IDS.mute);
    expect(mute).toMatchObject({
      label: '静音',
      iconSvg: icon('volume'),
      hostState: 'mute',
      states: { muted: { label: '取消静音', iconSvg: icon('muted') } },
    });
  });

  it('迷你播放器一行：已经是迷你播放器时写「返回完整界面」', () => {
    const label = (mini: boolean) =>
      buildTrayMenu({ t, icon, volumeScale: 'db', mini, desktopLyrics: CLOSED }).bottom.find(
        (item) => item.id === TRAY_IDS.miniPlayer,
      )?.label;
    expect(label(false)).toBe('迷你播放器');
    expect(label(true)).toBe('返回完整界面');
  });

  it('音量条绑定宿主音量，按用户选的刻度换算', () => {
    const volume = buildTrayMenu({
      t,
      icon,
      volumeScale: 'perceptual',
      mini: false,
      desktopLyrics: CLOSED,
    }).playback.find((item) => item.id === TRAY_IDS.volume);
    expect(volume).toEqual({
      id: TRAY_IDS.volume,
      type: 'slider',
      label: '音量',
      bind: 'volume',
      volumeScale: 'perceptual',
    });
  });

  it('顺序一行跟随宿主：非默认的顺序换成顺序名与图标，默认写「播放顺序」', () => {
    const order = buildTrayMenu({
      t,
      icon,
      volumeScale: 'db',
      mini: false,
      desktopLyrics: CLOSED,
    }).bottom.find((item) => item.id === TRAY_IDS.order);
    expect(order).toMatchObject({
      label: '播放顺序',
      iconSvg: icon('order:default'),
      hostState: 'playbackOrder',
    });
    expect(Object.keys(order?.states ?? {})).toEqual(ORDER_IDS.filter((id) => id !== 'default'));
    expect(order?.states?.['shuffle-albums']).toEqual({
      label: '乱序（专辑）',
      iconSvg: icon('order:shuffle-albums'),
    });
  });

  it('顺序的子菜单七项与宿主同序，每项由宿主切换与勾选', () => {
    const submenu = buildTrayMenu({
      t,
      icon,
      volumeScale: 'db',
      mini: false,
      desktopLyrics: CLOSED,
    }).bottom.find((item) => item.id === TRAY_IDS.order)?.submenu;
    expect(submenu?.map((item) => item.playbackOrder)).toEqual(ORDER_IDS);
    expect(submenu?.some((item) => 'checked' in item)).toBe(false);
  });

  it('桌面歌词两行可勾选，开着的一行图标换成勾；锁定那行只在开着时出', () => {
    const menu = buildTrayMenu({ t, icon, volumeScale: 'db', mini: false, desktopLyrics: CLOSED });
    expect(menu.bottom.find((item) => item.id === TRAY_IDS.desktopLyrics)?.iconSvg).toEqual(
      icon('desktopLyrics'),
    );
    expect(menu.bottom.find((item) => item.id === TRAY_IDS.desktopLyricsLock)?.iconSvg).toEqual(
      icon('desktopLyricsLock'),
    );
    const rows = (open: boolean, locked: boolean) =>
      buildTrayMenu({ t, icon, volumeScale: 'db', mini: false, desktopLyrics: { open, locked } })
        .bottom.filter((item) => item.id?.startsWith('desktopLyrics'))
        .map(({ label, checked, visible }) => ({ label, checked, visible }));
    expect(rows(false, true)).toEqual([
      { label: '桌面歌词', checked: false, visible: undefined },
      { label: '锁定桌面歌词', checked: true, visible: false },
    ]);
    expect(rows(true, false)[1]).toMatchObject({ checked: false, visible: true });
    const open = buildTrayMenu({
      t,
      icon,
      volumeScale: 'db',
      mini: false,
      desktopLyrics: { open: true, locked: false },
    }).bottom;
    expect(open.find((item) => item.id === TRAY_IDS.desktopLyrics)?.iconSvg).toEqual(
      icon('checked'),
    );
  });

  it('菜单配置关掉宿主注入的播放键与系统项', () => {
    expect(trayMenuConfig({ dark: true, css: 'x', backdrop: 'acrylic' })).toMatchObject({
      render: 'webview',
      showPlaybackControls: false,
      showSystemItems: false,
      autoNowPlaying: true,
      backdropDarkMode: true,
    });
  });
});

describe('托盘提示', () => {
  it(`最多 ${TRAY_TOOLTIP_MAX} 个 UTF-16 单元，补省略号，不劈开代理对`, () => {
    const long = 'a'.repeat(200);
    expect(truncateForTooltip(long)).toHaveLength(TRAY_TOOLTIP_MAX);
    expect(truncateForTooltip(long).endsWith('…')).toBe(true);
    // 第 127 个单元（下标 126）落在一个表情的低代理上：这个表情整个让出去。
    const emoji = `${'a'.repeat(125)}🎵🎵`;
    const cut = truncateForTooltip(emoji);
    expect(cut).toBe(`${'a'.repeat(125)}…`);
    expect(truncateForTooltip('short')).toBe('short');
  });

  it('写「艺术家 - 标题」，没有曲目时是产品名', () => {
    expect(trayTooltipOf(makeTrack())).toBe('Nujabes - Feather');
    expect(trayTooltipOf(null)).toBe('foobar2000');
  });
});
