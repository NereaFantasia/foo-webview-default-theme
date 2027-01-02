import type { LyricLine } from '@applemusic-like-lyrics/core';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { entries, resetEventLog } from '../../../../src/diagnostics/eventLog.ts';
import type { ConfigValue } from '../../../../src/host/configPref.ts';
import { en } from '../../../../src/i18n/en.ts';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { startDesktopLyrics } from '../../../../src/lyrics/desktop/desktopLyrics.ts';
import {
  DESKTOP_LYRICS_LINES_KEY,
  DESKTOP_LYRICS_VIEW_KEY,
  desktopLyricsMessage,
  parseDesktopLyricsLines,
  parseDesktopLyricsView,
  type DesktopLyricsCommand,
  type DesktopLyricsProcess,
} from '../../../../src/lyrics/desktop/desktopLyricsLink.ts';
import type { LyricsState } from '../../../../src/lyrics/lyricsService.ts';
import { TRAY_IDS } from '../../../../src/playback/trayMenu.ts';
import { DEFAULT_LYRICS_DISPLAY } from '../../../../src/lyrics/lyricsDisplay.ts';
import type { FontChoice } from '../../../../src/theme/fontStack.ts';
import { tealBrand } from '../../../../src/theme/brand.ts';
import { createMemoryConfigWriter } from '../../../fixtures/dataWriter.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost, type UnitHost } from '../../../fixtures/unitHost.ts';

interface TrackText {
  readonly title: string;
  readonly album: string;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const PREF_KEY = 'defaultTheme.desktopLyrics';

const LINES: LyricLine[] = [
  {
    words: [{ word: 'Every window', startTime: 6000, endTime: 9000 }],
    translatedLyric: '每扇窗',
    romanLyric: '',
    startTime: 6000,
    endTime: 9000,
    isBG: false,
    isDuet: false,
  },
];

function setup(
  config: Readonly<Record<string, ConfigValue>> = {},
  existing?: UnitHost,
  page = 'desktop-lyrics.html',
  track: TrackText | null = { title: 'Quiet Light', album: 'Sample Album' },
) {
  const host = existing ?? installFakeHost({ config });
  host.answerAll({
    window: {
      createPopup: { success: true, windowId: 'popup-1' },
      closePopup: { success: true },
      getAllWindows: { success: true, items: [] },
      getBounds: { success: true, x: 20, y: 30, width: 800, height: 500 },
      sendMessage: { success: true },
    },
    keyboard: {
      registerHotkey: { success: true, id: 1 },
      unregisterHotkey: { success: true },
    },
  });
  const store = createStore();
  const lyricsState = atom<LyricsState>({ status: 'idle' });
  const offset = atom(0);
  const process = atom<DesktopLyricsProcess>({
    optimize: DEFAULT_LYRICS_DISPLAY.optimize,
    maskMode: DEFAULT_LYRICS_DISPLAY.maskMode,
    maskChar: DEFAULT_LYRICS_DISPLAY.maskChar,
    overscan: DEFAULT_LYRICS_DISPLAY.overscan,
  });
  const font = atom<FontChoice>({ latin: '', cjk: '' });
  const shown = atom(false);
  const setOffset = vi.fn(async (seconds: number) => {
    store.set(offset, seconds);
    return true;
  });
  const seek = vi
    .fn<(key: string, seconds: number) => Promise<void>>()
    .mockResolvedValue(undefined);
  const service = startDesktopLyrics(
    store,
    {
      lyrics: { state: lyricsState, offset, setOffset, seek },
      track: atom(track),
      ramp: atom(tealBrand),
      shown,
      font,
      process,
      translate: atom(() => createTranslate(en, {})),
      writer: createMemoryConfigWriter(host.fb),
      menuIcon: () => undefined,
      page,
    },
    host.fb,
  );
  onTestFinished(() => service.dispose());
  const shared = async (key: string) => {
    const answer = await host.fb.sharedState.get(key);
    return answer.success ? answer.value : null;
  };
  const fromPopup = (command: DesktopLyricsCommand, source = 'popup-1') =>
    host.emit('window:message', { sourceWindowId: source, message: desktopLyricsMessage(command) });
  return {
    host,
    store,
    service,
    lyricsState,
    process,
    font,
    shown,
    setOffset,
    seek,
    shared,
    fromPopup,
  };
}

const popupInfo = (windowId: string, page = 'desktop-lyrics.html') => ({
  windowId,
  isMain: false,
  title: 'Desktop lyrics',
  url: `http://localhost:5190/${page}?windowId=${windowId}`,
  profile: 'desktopLyrics' as const,
  behavior: {},
  resolvedBehavior: {
    showInTaskbar: false,
    showInAltTab: false,
    keepVisibleOnShowDesktop: true,
    allowMinimize: false,
    owner: 'none' as const,
    noActivate: true,
  },
  backdropPolicy: {},
  resolvedBackdropPolicy: {
    activeEffect: 'none' as const,
    inactiveEffect: 'inherit' as const,
    darkMode: true,
    reapplyOnActivate: false,
  },
  capabilities: {
    supportsBackdropPolicy: true,
    supportsFrameless: true,
    supportsCornerPreference: false,
    supportsPopupBehavior: true,
    supportsMicaAlt: false,
    supportsFullscreen: true,
  },
  bounds: { x: 0, y: 0, width: 640, height: 472 },
  shell: null,
});

async function opened(config: Readonly<Record<string, ConfigValue>> = {}) {
  const setup_ = setup(config);
  await setup_.service.ready;
  setup_.service.setOpen(true);
  await settle();
  await settle();
  return setup_;
}

describe('startDesktopLyrics', () => {
  it('字号两种形态各记一份，弹窗的加减只改此刻的形态；译文没有自定义时随正文缩放', async () => {
    const { store, service, shared, fromPopup } = await opened();
    const view = async () => parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY));
    expect(await view()).toMatchObject({ mode: 'single', fontSize: 36, translationFontSize: 18 });
    fromPopup({ type: 'font', delta: 2 });
    await settle();
    expect(await view()).toMatchObject({ fontSize: 38, translationFontSize: 19 });
    expect(store.get(service.pref).fontSizes).toEqual({ single: 38, multi: 26 });
    service.update({ translationSize: 22, fontSizes: { single: 95, multi: 26 } });
    fromPopup({ type: 'font', delta: 2 });
    await settle();
    expect(await view()).toMatchObject({ fontSize: 96, translationFontSize: 22 });
  });

  it('桌面歌词自己的字体与字重，以及主窗口的界面字体，随视图推送；改了就重推', async () => {
    const { store, service, font, shared } = await opened();
    service.update({ fontFamily: 'Georgia', fontWeight: 450 });
    store.set(font, { latin: 'Inter', cjk: 'DengXian' });
    await settle();
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))).toMatchObject({
      font: 'Georgia',
      fontWeight: 450,
      uiFont: 'Inter',
      cjkFont: 'DengXian',
    });
  });

  it('歌词设置里各视图共用的几项随视图推送，改了就重推', async () => {
    const { store, process, shared } = await opened();
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))?.process.maskMode).toBe(
      '',
    );
    const next: DesktopLyricsProcess = {
      optimize: { ...DEFAULT_LYRICS_DISPLAY.optimize, tryAdvanceStartTime: false },
      maskMode: 'full-mask',
      maskChar: '#',
      overscan: 120,
    };
    store.set(process, next);
    await settle();
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))?.process).toEqual(next);
  });

  it('换形态：离开时记下窗口尺寸，换回来时交给弹窗恢复；存档重开后仍在', async () => {
    const { host, store, service, shared } = await opened({ [PREF_KEY]: { mode: 'multi' } });
    await service.setMode('single');
    expect(store.get(service.pref)).toMatchObject({
      mode: 'single',
      multilineSize: { width: 800, height: 500 },
    });
    host.answer('window.getBounds', { success: true, x: 20, y: 30, width: 1100, height: 300 });
    await service.setMode('multi');
    await settle();
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))).toMatchObject({
      mode: 'multi',
      multilineSize: { width: 800, height: 500 },
      singleWidth: 1100,
    });
    await vi.waitFor(() =>
      expect(host.config.get(PREF_KEY)).toMatchObject({ mode: 'multi', singleWidth: 1100 }),
    );
    const reopened = setup(Object.fromEntries(host.config));
    await reopened.service.ready;
    expect(reopened.store.get(reopened.service.pref)).toMatchObject({
      mode: 'multi',
      singleWidth: 1100,
    });
  });

  it('关着时换形态，下次打开按新形态的尺寸建窗，底边的中点不动', async () => {
    const bounds = { x: 100, y: 200, width: 800, height: 600 };
    const { host, service } = setup({ [PREF_KEY]: { mode: 'multi', bounds } });
    await service.ready;
    await service.setMode('single');
    service.setOpen(true);
    await settle();
    await settle();
    const created = host.callsTo('window.createPopup')[0];
    expect(created).toMatchObject({ width: 920 });
    expect(Number(created?.['x']) + 460).toBe(bounds.x + bounds.width / 2);
    expect(Number(created?.['height'])).toBeLessThan(bounds.height);
  });

  it('菜单：开着时工具栏留在场上，选中的一项立即生效；锁定时不弹', async () => {
    const { host, store, service, setOffset, shared, fromPopup } = await opened();
    const menuShown = async () =>
      parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))?.menu;
    let count = 0;
    host.answer('menu.show', () => ({ success: true, menuId: `menu-${(count += 1)}` }));
    const pick = async (itemId: string) => {
      fromPopup({ type: 'menu', at: { x: 300, y: 400 } });
      await settle();
      await settle();
      expect(await menuShown()).toBe(true);
      const menuId = `menu-${count}`;
      host.emit('menu:select', { menuId, itemId });
      host.emit('menu:dismiss', { menuId, reason: 'select' });
      await settle();
      await settle();
      expect(await menuShown()).toBe(false);
    };
    await pick('background:plate');
    expect(store.get(service.pref).backgrounds).toEqual({ single: 'plate', multi: 'plate' });
    await pick('align:left');
    expect(store.get(service.pref).align).toBe('left');
    await pick('motion:stage');
    expect(store.get(service.pref).singleMotion).toBe('stage');
    await pick('later:0.5');
    await pick('earlier:0.1');
    expect(setOffset).toHaveBeenLastCalledWith(0.4);
    await pick('mode:multi');
    expect(store.get(service.pref).mode).toBe('multi');
    await pick('blur');
    expect(store.get(service.pref).multiMotion.blur).toBe(true);
    await pick('lock');
    expect(store.get(service.pref).locked).toBe(true);
    const before = count;
    fromPopup({ type: 'menu', at: null });
    await settle();
    expect(count).toBe(before);
  });

  it('跳转只接受当前歌词版本，单句、锁定及旧版本均不执行', async () => {
    const { store, service, lyricsState, seek, shared, fromPopup } = await opened({
      [PREF_KEY]: { mode: 'multi' },
    });
    store.set(lyricsState, {
      status: 'ready',
      key: 'track',
      source: 'file',
      content: { kind: 'synced', lines: LINES },
    });
    await settle();
    const id = parseDesktopLyricsLines(await shared(DESKTOP_LYRICS_LINES_KEY))?.id;
    if (!id) throw new Error('缺少歌词版本');
    fromPopup({ type: 'seek', id, seconds: 6 });
    expect(seek).toHaveBeenLastCalledWith('track', 6);
    seek.mockClear();
    fromPopup({ type: 'seek', id: 'old', seconds: 6 });
    service.setLocked(true);
    fromPopup({ type: 'seek', id, seconds: 6 });
    service.setLocked(false);
    await service.setMode('single');
    fromPopup({ type: 'seek', id, seconds: 6 });
    expect(seek).not.toHaveBeenCalled();
  });

  it('打开时先写好显示参数与歌词，再按预设建透明置顶的弹窗，并记下开着', async () => {
    const { host, store, service, lyricsState, shared } = setup();
    store.set(lyricsState, {
      status: 'ready',
      key: 't',
      source: 'file',
      content: { kind: 'synced', lines: LINES },
    });
    await service.ready;
    service.setOpen(true);
    await settle();
    await settle();
    const create = host.callsTo('window.createPopup')[0];
    expect(create).toMatchObject({
      url: 'desktop-lyrics.html',
      profile: 'desktopLyrics',
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: true,
    });
    const writes = host.calls.map((call) => call.method);
    expect(writes.indexOf('state.set')).toBeLessThan(writes.indexOf('window.createPopup'));
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))).toMatchObject({
      align: 'center',
      fontSize: 36,
      sung: tealBrand[120],
      plate: false,
      title: 'Quiet Light',
      album: 'Sample Album',
    });
    expect(parseDesktopLyricsLines(await shared(DESKTOP_LYRICS_LINES_KEY))?.lines).toEqual([
      { ...LINES[0], words: [{ ...LINES[0]?.words[0], romanWord: '', obscene: false }] },
    ]);
    expect(store.get(service.state).status).toBe('open');
    await vi.waitFor(() => expect(host.config.get(PREF_KEY)).toMatchObject({ open: true }));
  });

  it('没有曲目时显示功能名，窗口看得见、抓得到', async () => {
    const { service, shared } = setup({}, undefined, undefined, null);
    await service.ready;
    service.setOpen(true);
    await settle();
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))).toMatchObject({
      title: en['desktopLyrics.title'],
      album: '',
    });
  });

  it('偏好里记着开着时，读回存档后就打开', async () => {
    const { host, service } = setup({ [PREF_KEY]: { open: true, locked: true } });
    await service.ready;
    await settle();
    expect(host.callsTo('window.createPopup')[0]).toMatchObject({ resizable: false });
  });

  it('建窗失败时记成关着并标出失败', async () => {
    const { host, store, service } = setup();
    host.answer('window.createPopup', hostFailure('OPERATION_FAILED'));
    await service.ready;
    service.setOpen(true);
    await settle();
    expect(store.get(service.state)).toMatchObject({ status: 'closed', failed: true });
  });

  it('弹窗的时间校正按 0.1 秒累加，点当前值恢复原时间', async () => {
    const { setOffset, fromPopup } = await opened();
    for (let i = 0; i < 3; i += 1) fromPopup({ type: 'offset', delta: 0.1 });
    expect(setOffset).toHaveBeenLastCalledWith(0.3);
    fromPopup({ type: 'offset', delta: null });
    expect(setOffset).toHaveBeenLastCalledWith(0);
  });

  it('只认自己弹窗发来的命令', async () => {
    const { store, service, fromPopup } = await opened();
    fromPopup({ type: 'lock', locked: true }, 'someone-else');
    expect(store.get(service.pref).locked).toBe(false);
    fromPopup({ type: 'lock', locked: true });
    expect(store.get(service.pref).locked).toBe(true);
  });

  it('弹窗的关闭键关窗并记成关；宿主自己关掉弹窗时同样记成关', async () => {
    const first = await opened();
    first.fromPopup({ type: 'close' });
    expect(first.host.callsTo('window.closePopup')).toEqual([{ windowId: 'popup-1' }]);
    expect(first.store.get(first.service.pref).open).toBe(false);

    const second = await opened();
    second.host.emit('window:popupClosed', { windowId: 'popup-1' });
    expect(second.store.get(second.service.state).status).toBe('closed');
    expect(second.store.get(second.service.pref).open).toBe(false);
  });

  it('主窗口持续显示歌词时关掉隐藏着的窗口，仍算开着；不再显示时按最新的歌词重新建窗', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const env = setup();
    await env.service.ready;
    env.service.setOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    const created = () => env.host.callsTo('window.createPopup').length;
    const closed = () => env.host.callsTo('window.closePopup').length;

    // 短暂切到主窗口不关
    env.store.set(env.shown, true);
    await vi.advanceTimersByTimeAsync(5_000);
    env.store.set(env.shown, false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([created(), closed()]).toEqual([1, 0]);

    env.store.set(env.shown, true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(closed()).toBe(1);
    // 宿主随后报这扇窗口关闭，不当成用户关掉
    env.host.emit('window:popupClosed', { windowId: 'popup-1' });
    expect(env.store.get(env.service.state).status).toBe('open');
    expect(env.store.get(env.service.pref).open).toBe(true);

    env.store.set(env.lyricsState, {
      status: 'ready',
      key: 'a',
      source: 'embedded',
      content: { kind: 'synced', lines: LINES },
    });
    env.store.set(env.shown, false);
    await vi.advanceTimersByTimeAsync(0);
    expect(created()).toBe(2);
    expect(parseDesktopLyricsView(await env.shared(DESKTOP_LYRICS_VIEW_KEY))?.hidden).toBe(false);
    expect(
      parseDesktopLyricsLines(await env.shared(DESKTOP_LYRICS_LINES_KEY))?.lines?.[0]?.words[0],
    ).toMatchObject({ word: 'Every window' });
  });

  it('窗口因隐藏而关着时关掉桌面歌词，之后不再建窗', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const env = setup();
    await env.service.ready;
    env.service.setOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    env.store.set(env.shown, true);
    await vi.advanceTimersByTimeAsync(60_000);
    env.service.toggle();
    env.store.set(env.shown, false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(env.store.get(env.service.state).status).toBe('closed');
    expect(env.host.callsTo('window.createPopup')).toHaveLength(1);
  });

  it('托盘的两行：一行开关，一行锁定', async () => {
    const { host, store, service } = setup();
    await service.ready;
    host.emit('tray:menuItemClicked', { id: TRAY_IDS.desktopLyrics });
    await settle();
    expect(host.callsTo('window.createPopup')).toHaveLength(1);
    host.emit('tray:menuItemClicked', { id: TRAY_IDS.desktopLyricsLock });
    expect(store.get(service.pref).locked).toBe(true);
  });

  it('热键被宿主拒收时，日志里记下是哪一个，不记组合键', async () => {
    resetEventLog();
    const { host, service } = setup();
    await service.ready;
    host.answer('keyboard.registerHotkey', hostFailure('OPERATION_FAILED'));
    expect(await service.setHotkey('lock', 'Ctrl+Alt+L')).toBe(false);
    expect(entries()).toEqual([
      expect.objectContaining({ tag: 'host', event: 'hotkey.failed', fields: { name: 'lock' } }),
    ]);
    resetEventLog();
    host.answer('keyboard.registerHotkey', { success: true, id: 3 });
    expect(await service.setHotkey('toggle', 'Ctrl+Alt+T')).toBe(true);
    expect(entries()).toEqual([]);
  });

  it('热键被宿主拒收时标出来；换掉组合时先摘旧的', async () => {
    const { host, store, service } = setup();
    await service.ready;
    host.answer('keyboard.registerHotkey', hostFailure('OPERATION_FAILED'));
    expect(await service.setHotkey('toggle', 'Ctrl+Alt+L')).toBe(false);
    expect(store.get(service.state).hotkeyTaken.has('toggle')).toBe(true);
    host.answer('keyboard.registerHotkey', { success: true, id: 2 });
    expect(await service.setHotkey('toggle', 'Ctrl+Alt+K')).toBe(true);
    expect(store.get(service.state).hotkeyTaken.has('toggle')).toBe(false);
    expect(await service.setHotkey('toggle', '')).toBe(true);
    expect(host.callsTo('keyboard.unregisterHotkey').at(-1)).toEqual({ key: 'Ctrl+Alt+K' });
    host.emit('keyboard:hotkey', {
      id: 2,
      key: 'Ctrl+Alt+K',
      action: 'defaultTheme.desktopLyrics.toggle',
    });
    await settle();
    expect(host.callsTo('window.createPopup')).toHaveLength(1);
  });

  it('移回屏幕下方：开着时让弹窗自己挪，并忘掉记下的位置', async () => {
    const { host, store, service } = await opened({
      [PREF_KEY]: { bounds: { x: 10, y: 10, width: 640, height: 472 } },
    });
    service.resetPosition();
    await settle();
    expect(store.get(service.pref).bounds).toBeNull();
    expect(host.callsTo('window.sendMessage').at(-1)).toMatchObject({
      targetWindowId: 'popup-1',
      message: { command: { type: 'recenter' } },
    });
  });

  it('主窗口页面重载后认领开着的弹窗：不新建、不关掉，命令照收，共享状态重写一遍', async () => {
    const { host, store, service, fromPopup, shared } = setup({ [PREF_KEY]: { open: true } });
    host.answer('window.getAllWindows', {
      success: true,
      items: [popupInfo('popup_1'), popupInfo('popup_2')],
    });
    await service.ready;
    await settle();
    expect(host.callsTo('window.createPopup')).toHaveLength(0);
    expect(host.callsTo('window.closePopup')).toEqual([{ windowId: 'popup_2' }]);
    expect(store.get(service.state).status).toBe('open');
    expect(parseDesktopLyricsView(await shared(DESKTOP_LYRICS_VIEW_KEY))).not.toBeNull();
    fromPopup({ type: 'font', delta: 2 }, 'popup_1');
    expect(store.get(service.pref).fontSizes.single).toBe(38);
  });

  it('开着的弹窗是别的版本的页面时关掉重开：旧页面读不懂新的显示参数', async () => {
    const page = (version: string) => `versions/${version}/desktop-lyrics.html`;
    const { host, service } = setup({ [PREF_KEY]: { open: true } }, undefined, page('new'));
    host.answer('window.getAllWindows', {
      success: true,
      items: [popupInfo('popup_old', page('old'))],
    });
    await service.ready;
    await settle();
    expect(host.callsTo('window.closePopup')).toEqual([{ windowId: 'popup_old' }]);
    expect(host.callsTo('window.createPopup')).toHaveLength(1);
  });

  it('同一份歌词的 id 不随主窗口页面重载而变', async () => {
    let host: UnitHost | undefined;
    for (let page = 0; page < 2; page += 1) {
      const loaded = setup({}, host);
      host = loaded.host;
      const { store, service, lyricsState } = loaded;
      store.set(lyricsState, {
        status: 'ready',
        key: 't',
        source: 'file',
        content: { kind: 'synced', lines: LINES },
      });
      await service.ready;
      service.setOpen(true);
      await settle();
      service.dispose();
    }
    const ids = (host?.callsTo('state.set') ?? [])
      .filter((params) => params['key'] === DESKTOP_LYRICS_LINES_KEY)
      .map((params) => parseDesktopLyricsLines(params['value'])?.id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
  });
});
