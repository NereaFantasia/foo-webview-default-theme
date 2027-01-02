import { atom, createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { startOnlineTracks } from '../../../src/playback/onlineTracks.ts';
import { miniWindowAtom } from '../../../src/host/miniWindow.ts';
import { startPlayback } from '../../../src/playback/playback.ts';
import { ORDER_IDS } from '../../../src/playback/playbackOrder.ts';
import { chooseVolumeScale } from '../../../src/playback/volumeScale.ts';
import {
  MENU_COALESCE_MS,
  startTray,
  trayAtom,
  type TrayDeps,
} from '../../../src/playback/tray.ts';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import type { MusicTracksRequest } from '../../../src/server/musicProtocol.ts';
import { chooseTrayClick, TRAY_CLICKS_KEY } from '../../../src/playback/trayClicks.ts';
import { accentRampAtom } from '../../../src/theme/accentState.ts';
import { chooseBaseAccent, chooseCustomAccent } from '../../../src/theme/baseAccent.ts';
import { capsuleTint, MENU_TINT_PERCENT } from '../../../src/theme/capsuleMaterial.ts';
import { watchColorScheme } from '../../../src/theme/colorScheme.ts';
import { startBackdrop } from '../../../src/theme/backdrop.ts';
import { themeFor, themeWithRamp } from '../../../src/theme/themes.ts';
import { menuBackgroundAtom } from '../../../src/theme/windowSurface.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { fakeMedia } from '../../fixtures/fakeMedia.ts';
import { hostFailure, isRecord } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const DARK = '(prefers-color-scheme: dark)';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const TRAY_METHODS = ['tray.create', 'tray.setMenuZones', 'tray.setTooltip', 'tray.destroy'];

/** 同时起播放服务与托盘，不等就绪：扣留宿主应答的测试要在中途插手 */
function launch(host: UnitHost, client?: Parameters<typeof startOnlineTracks>[1]) {
  const store = createStore();
  const media = fakeMedia({ [DARK]: false });
  watchColorScheme(store, media.matchMedia);
  chooseVolumeScale(store, 'db', null);
  const playback = startPlayback(store, host.fb, client && startOnlineTracks(store, client));
  const deps: TrayDeps = {
    icon: () => undefined,
    configWriter: createMemoryConfigWriter(host.fb),
    desktopLyrics: atom({ open: false, locked: false }),
    history: { navigate: vi.fn() },
    mini: { enter: vi.fn(async () => {}), leave: vi.fn(async () => {}) },
  };
  const tray = startTray(store, deps, host.fb);
  // 还没到点的重发会发给下一个测试的宿主替身，测试结束就释放
  onTestFinished(() => tray.dispose());
  const ready = Promise.all([playback.ready, tray.ready]);
  const trayCalls = () => host.calls.filter((call) => TRAY_METHODS.includes(call.method));
  return { store, tray, deps, media, ready, trayCalls };
}

async function start(host: UnitHost) {
  const launched = launch(host);
  await launched.ready;
  await settle();
  return launched;
}

/** 一次 `setMenuZones` 下发的三区各有哪些项的 id */
function zonesOf(params: Record<string, unknown> | undefined): Record<string, string[]> {
  const idsOf = (items: unknown) =>
    Array.isArray(items) ? items.map((item) => String(isRecord(item) ? item['id'] : '')) : [];
  return {
    top: idsOf(params?.['top']),
    playback: idsOf(params?.['playback']),
    bottom: idsOf(params?.['bottom']),
  };
}

/** 一次 `setMenuZones` 下发里某一区 id 为 `id` 的那一项 */
function itemOf(params: Record<string, unknown> | undefined, zone: string, id: string): unknown {
  const items = params?.[zone];
  return Array.isArray(items)
    ? items.find((item) => isRecord(item) && item['id'] === id)
    : undefined;
}

/** 宿主此刻每种点击的动作 */
function clickActions(host: UnitHost): Record<string, unknown> {
  return Object.fromEntries(
    host
      .callsTo('tray.setClickAction')
      .map(({ gesture, action }) => [String(gesture ?? 'click'), action]),
  );
}

describe('startTray', () => {
  it.each(['10.0.0', '13.0.0'])(
    '平台版本 %s 的托盘材质跟随系统检测结果',
    async (platformVersion) => {
      const host = installFakeHost();
      vi.stubGlobal('navigator', {
        userAgentData: {
          platform: 'Windows',
          getHighEntropyValues: async () => ({ platformVersion }),
        },
      });
      const { store, tray } = await start(host);
      expect(host.callsTo('tray.setMenuZones').at(-1)?.['config']).toMatchObject({
        backdrop: 'none',
      });
      const backdrop = startBackdrop(store, host.fb, null);
      await backdrop.ready;
      await new Promise((resolve) => setTimeout(resolve, MENU_COALESCE_MS + 30));
      expect(host.callsTo('tray.setMenuZones').at(-1)?.['config']).toMatchObject({
        backdrop: platformVersion === '10.0.0' ? 'none' : 'acrylic',
        css: expect.stringContaining(
          `background: ${capsuleTint(store.get(menuBackgroundAtom), platformVersion === '10.0.0' ? 100 : MENU_TINT_PERCENT)}`,
        ),
      });
      backdrop.dispose();
      tray.dispose();
    },
  );

  it('图标最先建，再下发两只开关与菜单：三区与配置一次替换', async () => {
    const host = installFakeHost();
    const { trayCalls } = await start(host);
    expect(trayCalls().map((call) => call.method)).toEqual(['tray.create', 'tray.setMenuZones']);
    expect(host.callsTo('tray.create')).toEqual([{ tooltip: 'foobar2000' }]);
    const [menu] = host.callsTo('tray.setMenuZones');
    expect(zonesOf(menu)).toEqual({
      top: ['np'],
      playback: ['prev', 'playPause', 'next', 'mute', 'volume'],
      bottom: [
        'order',
        'desktopLyrics',
        'desktopLyricsLock',
        'undefined',
        '_sys_show',
        'miniPlayer',
        'undefined',
        '_sys_exit',
      ],
    });
    expect(menu?.['config']).toMatchObject({ backdropDarkMode: false, showSystemItems: false });
  });

  it('缺省单击显隐主窗、双击照单击、中键播放或暂停，由宿主执行，在建图标之前设好', async () => {
    const host = installFakeHost();
    await start(host);
    const order = host.calls.map(({ method }) => method);
    const created = order.indexOf('tray.create');
    expect(order.lastIndexOf('tray.setClickAction')).toBeLessThan(created);
    expect(clickActions(host)).toEqual({
      click: 'toggleMainWindow',
      doubleClick: 'followClick',
      middleClick: 'play-pause',
    });
  });

  it('点击动作照保存过的设，不认识的动作用缺省；改了立即交给宿主', async () => {
    const saved = JSON.stringify({ click: 'next', doubleClick: 'dance', middleClick: 'none' });
    installPrefStorage({
      getItem: (key) => (key === TRAY_CLICKS_KEY ? saved : null),
      setItem() {},
    });
    onTestFinished(() => installPrefStorage(null));
    const host = installFakeHost();
    const { store } = await start(host);
    const expected = { click: 'next', doubleClick: 'followClick', middleClick: 'none' };
    expect(clickActions(host)).toEqual(expected);
    chooseTrayClick(store, 'doubleClick', 'toggle-mute');
    await settle();
    expect(clickActions(host)).toEqual({ ...expected, doubleClick: 'toggle-mute' });
  });

  it('点击动作改到宿主接受后，收走错误', async () => {
    const host = installFakeHost();
    host.answer('tray.setClickAction', hostFailure('OPERATION_FAILED'));
    const { store } = await start(host);
    host.answer('tray.setClickAction', { success: true });
    chooseTrayClick(store, 'click', 'next');
    await settle();
    expect(store.get(trayAtom).failure).toBeNull();
  });

  it('点击动作设不上只记一笔，图标与菜单照常', async () => {
    const host = installFakeHost();
    host.answer('tray.setClickAction', hostFailure('OPERATION_FAILED'));
    const { store } = await start(host);
    expect(store.get(trayAtom).failure).toBe('click');
    expect(host.callsTo('tray.create')).toHaveLength(1);
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(1);
  });

  it('图标建不成照走后面，只记一笔', async () => {
    const host = installFakeHost();
    host.answer('tray.create', hostFailure('OPERATION_FAILED'));
    const { store } = await start(host);
    expect(store.get(trayAtom).failure).toBe('create');
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(1);
  });

  it(`深浅、刻度这些输入变了整份重发，${MENU_COALESCE_MS} ms 内的变化合成一次`, async () => {
    const host = installFakeHost();
    const { store, media } = await start(host);
    vi.useFakeTimers();
    chooseVolumeScale(store, 'perceptual', null);
    media.set(DARK, true);
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    const menus = host.callsTo('tray.setMenuZones');
    expect(menus).toHaveLength(2);
    expect(menus[1]?.['config']).toMatchObject({ backdropDarkMode: true });
    expect(itemOf(menus[1], 'playback', 'volume')).toMatchObject({ volumeScale: 'perceptual' });
  });

  it('播放状态、音量与顺序变了不重发：这几项由宿主在打开菜单时填写', async () => {
    const host = installFakeHost();
    await start(host);
    vi.useFakeTimers();
    host.emit('playback:paused', { paused: true });
    host.emit('playback:volumeChanged', { volume: 50, volumeDb: -6, muted: false, isMuted: false });
    host.emit('playback:orderChanged', { order: 3, orderIndex: 3 });
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(1);
  });

  it('强调色变了整份重发：菜单里的强调色（音量条、勾）跟着主窗口，不停在青绿', async () => {
    const host = installFakeHost();
    const { store } = await start(host);
    const teal = themeFor('light').colorBrandForeground1;
    expect(host.callsTo('tray.setMenuZones').at(-1)?.['config']).toMatchObject({
      css: expect.stringContaining(teal),
    });
    vi.useFakeTimers();
    chooseBaseAccent(store, 'custom', null);
    chooseCustomAccent(store, '#c2185b', null);
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    const custom = themeWithRamp('light', store.get(accentRampAtom)).colorBrandForeground1;
    expect(custom).not.toBe(teal);
    const menus = host.callsTo('tray.setMenuZones');
    expect(menus).toHaveLength(2);
    expect(menus[1]?.['config']).toMatchObject({ css: expect.stringContaining(custom) });
  });

  it('上一次下发还没回来也照发，宿主留后一次；前一次的失败不记，最近一次的才记', async () => {
    vi.useFakeTimers();
    const host = installFakeHost();
    const menus = host.hold('tray.setMenuZones');
    const { store, media, ready } = launch(host);
    await vi.advanceTimersByTimeAsync(0);
    expect(menus.pending).toHaveLength(1);

    media.set(DARK, true);
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(menus.pending).toHaveLength(2);
    expect(menus.pending[1]?.['config']).toMatchObject({ backdropDarkMode: true });
    // 宿主按先后作答：前一次的失败先到，那时后一次已经发出
    menus.respond(0, hostFailure('OPERATION_FAILED'));
    menus.respond(0);
    await ready;
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get(trayAtom).failure).toBeNull();

    menus.release();
    host.answer('tray.setMenuZones', hostFailure('OPERATION_FAILED'));
    media.set(DARK, false);
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(store.get(trayAtom).failure).toBe('menu');
  });

  it('页面加载时已在放歌：曲目的初读赶在图标建好之前到，订上之后补发提示', async () => {
    const host = installFakeHost();
    host.answer('playback.getCurrentTrack', { success: true, found: true, track: makeTrack() });
    const read = host.hold('playback.getCurrentTrack');
    const create = host.hold('tray.create');
    const { ready } = launch(host);
    await vi.waitFor(() => expect(create.pending).toEqual([{ tooltip: 'foobar2000' }]));
    read.release();
    await settle();
    create.release();
    await ready;
    await settle();
    expect(host.callsTo('tray.setTooltip')).toEqual([{ tooltip: 'Nujabes - Feather' }]);
  });

  it('在线曲目的歌曲卡由主题给：展示信息到了才补上曲名、艺人与封面并重发；本地曲目之间换曲不重发', async () => {
    const host = installFakeHost();
    const path = 'http://127.0.0.1:51234/music/stream/wy/7.mp3?q=320k';
    host.answer('playback.getCurrentTrack', {
      success: true,
      found: true,
      track: makeTrack({ path, title: path, artist: '', artists: [] }),
    });
    const info = {
      ref: { platform: 'wy', id: '7' },
      title: '在线曲目',
      subtitle: null,
      artists: [{ ref: null, name: '艺人' }],
      album: null,
      durationMs: 1000,
      artwork: 'https://p1.music.126.net/abc/123.jpg',
      qualities: [],
      access: null,
    } as const;
    let answer: (value: (typeof info)[]) => void = () => {};
    const client = {
      tracks: vi.fn(() => new Promise<(typeof info)[]>((resolve) => (answer = resolve))),
    };
    const { store, ready } = launch(host, client);
    await ready;
    await settle();
    const top = () => host.callsTo('tray.setMenuZones').at(-1)?.['top'];
    const unknown = store.get(translateAtom)('online.unknownTitle');
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(1);
    expect(top()).toMatchObject([{ type: 'nowplaying', title: unknown }]);
    expect(top()).not.toMatchObject([{ cover: expect.anything() }]);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    vi.useFakeTimers();
    answer([info]);
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(2);
    expect(top()).toMatchObject([
      {
        type: 'nowplaying',
        title: '在线曲目',
        subtitle: '艺人',
        cover: 'https://p1.music.126.net/abc/123.jpg?param=256y256',
      },
    ]);

    // 换到本地曲目：歌曲卡回到留空，由宿主补，再换一首本地曲目不重发
    host.emit('playback:trackChanged', makeTrack());
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(3);
    expect(top()).toEqual([{ id: 'np', type: 'nowplaying', label: expect.any(String) }]);
    host.emit('playback:trackChanged', makeTrack({ path: 'file://E:/Music/other.flac' }));
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(3);
  });

  it('在线封面先取回来再写进菜单，打开时不用联网；换到没有封面的曲目不留上一首的图', async () => {
    const host = installFakeHost();
    const track = (id: string) => {
      const path = `http://127.0.0.1:51234/music/stream/wy/${id}.mp3?q=320k`;
      return makeTrack({ path, title: path, artist: '', artists: [] });
    };
    host.answer('playback.getCurrentTrack', { success: true, found: true, track: track('7') });
    const client = {
      tracks: async ({ platform, ids }: MusicTracksRequest) =>
        ids.map((id) => ({
          ref: { platform, id },
          title: `在线曲目 ${id}`,
          subtitle: null,
          artists: [],
          album: null,
          durationMs: 1000,
          artwork: id === '7' ? 'https://p1.music.126.net/abc/123.jpg' : '',
          qualities: [],
          access: null,
        })),
    };
    const fetched = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal('fetch', fetched);
    const { ready } = launch(host, client);
    await ready;
    const top = () => host.callsTo('tray.setMenuZones').at(-1)?.['top'];
    await vi.waitFor(() =>
      expect(top()).toMatchObject([{ title: '在线曲目 7', cover: 'data:image/jpeg;base64,AQID' }]),
    );
    expect(fetched).toHaveBeenCalledTimes(1);

    host.emit('playback:trackChanged', track('8'));
    await vi.waitFor(() => expect(top()).toMatchObject([{ title: '在线曲目 8' }]));
    expect(top()).not.toMatchObject([{ cover: expect.anything() }]);

    // 换回来时图还在，不再取
    host.emit('playback:trackChanged', track('7'));
    await vi.waitFor(() =>
      expect(top()).toMatchObject([{ title: '在线曲目 7', cover: 'data:image/jpeg;base64,AQID' }]),
    );
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('提示跟着曲目走，同值不重发', async () => {
    const host = installFakeHost();
    await start(host);
    const track = makeTrack();
    host.emit('playback:trackChanged', track);
    host.emit('playback:edited', { ...track, rating: 4 });
    await settle();
    expect(host.callsTo('tray.setTooltip')).toEqual([{ tooltip: 'Nujabes - Feather' }]);
  });

  it('页面挂起时也能用：播放键、音量条与顺序子项交给宿主执行，宿主照收这些键', async () => {
    const host = installFakeHost();
    const { store } = await start(host);
    expect(store.get(trayAtom).failure).toBeNull();
    const [menu] = host.callsTo('tray.setMenuZones');
    expect(itemOf(menu, 'playback', 'playPause')).toMatchObject({
      playbackAction: 'play-pause',
      hostState: 'playback',
    });
    expect(itemOf(menu, 'playback', 'volume')).toMatchObject({ bind: 'volume', volumeScale: 'db' });
    const order = itemOf(menu, 'bottom', 'order');
    const submenu = isRecord(order) && Array.isArray(order['submenu']) ? order['submenu'] : [];
    expect(submenu.map((item) => (isRecord(item) ? item['playbackOrder'] : null))).toEqual(
      ORDER_IDS,
    );
  });

  it('点歌曲卡叫出主窗口并进正在播放；已经是迷你播放器时只叫出窗口', async () => {
    const host = installFakeHost();
    const { store, deps } = await start(host);
    host.emit('tray:menuItemClicked', { id: 'np' });
    host.emit('tray:menuItemClicked', { id: 'unknown' });
    await settle();
    expect(host.callsTo('window.focus')).toHaveLength(1);
    expect(deps.history.navigate).toHaveBeenCalledExactlyOnceWith({ id: 'nowPlaying' });
    store.set(miniWindowAtom, { ...store.get(miniWindowAtom), active: true });
    host.emit('tray:menuItemClicked', { id: 'np' });
    await settle();
    expect(host.callsTo('window.focus')).toHaveLength(2);
    expect(deps.history.navigate).toHaveBeenCalledOnce();
  });

  it('点迷你播放器先叫出主窗口再切换；窗口形态变了菜单重发，再点就返回完整界面', async () => {
    const host = installFakeHost();
    const { store, deps } = await start(host);
    host.emit('tray:menuItemClicked', { id: 'miniPlayer' });
    await settle();
    expect(host.callsTo('window.focus')).toHaveLength(1);
    expect(deps.mini.enter).toHaveBeenCalledOnce();
    vi.useFakeTimers();
    store.set(miniWindowAtom, { ...store.get(miniWindowAtom), active: true });
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    vi.useRealTimers();
    expect(itemOf(host.callsTo('tray.setMenuZones').at(-1), 'bottom', 'miniPlayer')).toMatchObject({
      label: store.get(translateAtom)('mini.restore'),
    });
    host.emit('tray:menuItemClicked', { id: 'miniPlayer' });
    await settle();
    expect(deps.mini.leave).toHaveBeenCalledOnce();
    expect(deps.mini.enter).toHaveBeenCalledOnce();
  });

  it.each(['visible', 'hidden'] as const)(
    '页面为 %s 时，图标单击与双击均不由主题发起窗口命令',
    async (visibilityState) => {
      vi.stubGlobal('document', { visibilityState });
      const host = installFakeHost();
      await start(host);
      host.emit('tray:click', { button: 0, x: 0, y: 0 });
      host.emit('tray:doubleClick', { x: 0, y: 0 });
      await settle();
      expect(host.calls.filter(({ method }) => method.startsWith('window.'))).toEqual([]);
    },
  );

  it('页面恢复后再收到隐藏期间的图标点击，不会重新最小化', async () => {
    const page = { visibilityState: 'hidden' };
    vi.stubGlobal('document', page);
    const host = installFakeHost();
    await start(host);
    const pendingClicks = [
      { button: 0, x: 10, y: 20 },
      { button: 0, x: 10, y: 20 },
    ];

    // 页面挂起期间的点击，在原生恢复窗口、页面重新可见之后才送达
    page.visibilityState = 'visible';
    for (const click of pendingClicks) host.emit('tray:click', click);
    await settle();
    expect(host.calls.filter(({ method }) => method.startsWith('window.'))).toEqual([]);
  });

  it('释放时销毁建过的图标', async () => {
    const host = installFakeHost();
    const { tray } = await start(host);
    tray.dispose();
    await settle();
    expect(host.callsTo('tray.destroy')).toHaveLength(1);
    expect(host.listenerCount('tray:menuItemClicked')).toBe(0);
  });

  it('建图标途中释放：图标建成后补销毁，菜单与订阅都不再有', async () => {
    const host = installFakeHost();
    const create = host.hold('tray.create');
    const { tray, ready, trayCalls } = launch(host);
    await settle();
    tray.dispose();
    create.release();
    await ready;
    await settle();
    expect(trayCalls().map((call) => call.method)).toEqual(['tray.create', 'tray.destroy']);
    expect(host.listenerCount('tray:menuItemClicked')).toBe(0);
  });

  it('释放后合并窗口里的变化不再下发', async () => {
    const host = installFakeHost();
    const { tray, media } = await start(host);
    vi.useFakeTimers();
    media.set(DARK, true);
    tray.dispose();
    await vi.advanceTimersByTimeAsync(MENU_COALESCE_MS);
    expect(host.callsTo('tray.setMenuZones')).toHaveLength(1);
    expect(host.callsTo('tray.destroy')).toHaveLength(1);
  });

  it('开关下发失败记一笔；这只开关再下发成功后清掉，别的开关成功不替它清', async () => {
    const host = installFakeHost();
    const { store, tray } = await start(host);
    host.answer('tray.setCloseToTray', hostFailure('OPERATION_FAILED'));
    await tray.setSwitch('closeToTray', true);
    expect(store.get(trayAtom).failure).toBe('closeToTray');

    await tray.setSwitch('minimizeToTray', true);
    expect(store.get(trayAtom).failure).toBe('closeToTray');

    host.answer('tray.setCloseToTray', { success: true });
    await tray.setSwitch('closeToTray', false);
    expect(store.get(trayAtom).failure).toBeNull();
  });

  it('拨开关立即翻转；保存失败另记未保存，不算宿主拒收，再拨存住后清掉', async () => {
    const host = installFakeHost();
    const { store, tray } = await start(host);
    const held = host.hold('config.set');
    const failing = tray.setSwitch('closeToTray', true);
    expect(store.get(trayAtom).switches.closeToTray).toBe(true);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    held.respond(0, hostFailure('OPERATION_FAILED'));
    await failing;
    expect(store.get(trayAtom)).toMatchObject({
      failure: null,
      unsaved: { minimizeToTray: false, closeToTray: true },
    });

    held.release();
    await tray.setSwitch('closeToTray', false);
    expect(store.get(trayAtom).unsaved.closeToTray).toBe(false);
    expect(host.config.get('defaultTheme.tray.closeToTray')).toBe(false);
  });

  it('同一只开关连拨两次：先发那次晚到的失败不覆盖后一次的结果', async () => {
    const host = installFakeHost();
    const { store, tray } = await start(host);
    const held = host.hold('config.set');
    const first = tray.setSwitch('minimizeToTray', true);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    const second = tray.setSwitch('minimizeToTray', false);
    held.respond(0, hostFailure('OPERATION_FAILED'));
    await first;
    expect(store.get(trayAtom).unsaved.minimizeToTray).toBe(false);
    await vi.waitFor(() => expect(held.pending).toHaveLength(1));
    held.respond(0);
    await second;
    expect(store.get(trayAtom)).toMatchObject({
      switches: { minimizeToTray: false },
      unsaved: { minimizeToTray: false },
    });
  });
});
