import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { miniWindowAtom } from '../../../../src/host/miniWindow.ts';
import { startNavHistory } from '../../../../src/nav/navHistory.ts';
import { sidebarPrefsAtom, startSidebarPrefs } from '../../../../src/nav/sidebar/sidebarPrefs.ts';
import {
  SIDEBAR_SHIFT_MS,
  sidebarFormOf,
  sidebarViewAtom,
  startSidebarView,
} from '../../../../src/nav/sidebar/sidebarView.ts';
import { fakeMedia } from '../../../fixtures/fakeMedia.ts';

const WIDE = '(min-width: 1008px)';
const TIGHT = '(min-width: 641px)';
const SINGLE_ROW = '(min-width: 481px)';

function start(width: 'wide' | 'tight' | 'hidden' = 'wide') {
  const media = fakeMedia({ [WIDE]: width === 'wide', [TIGHT]: width !== 'hidden' });
  const store = createStore();
  const prefs = startSidebarPrefs(store, null);
  const history = startNavHistory(store, { id: 'albums' });
  const view = startSidebarView(store, media.matchMedia);
  const resize = (next: 'wide' | 'tight' | 'hidden') => {
    // 真窗口跨档时两条查询按先后各报一次，这里也分两次报。
    media.set(WIDE, next === 'wide');
    media.set(TIGHT, next !== 'hidden');
  };
  return { media, store, prefs, history, view, resize, state: () => store.get(sidebarViewAtom) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('sidebarFormOf', () => {
  it('宽档照存档，隐藏了就不显示；中窄档只有图标态，隐藏了就不显示；最窄一档不显示', () => {
    expect(sidebarFormOf('wide', { hidden: false, rail: false })).toBe('expanded');
    expect(sidebarFormOf('wide', { hidden: false, rail: true })).toBe('rail');
    expect(sidebarFormOf('wide', { hidden: true, rail: false })).toBe('none');
    expect(sidebarFormOf('wide', { hidden: true, rail: true })).toBe('none');
    expect(sidebarFormOf('tight', { hidden: false, rail: false })).toBe('rail');
    expect(sidebarFormOf('tight', { hidden: true, rail: false })).toBe('none');
    expect(sidebarFormOf('hidden', { hidden: false, rail: true })).toBe('none');
  });
});

describe('startSidebarView', () => {
  it('顶部排不排得下一行与侧边栏的分档各判各的，释放后不再跟随窗口', () => {
    const { media, view, state } = start('hidden');
    expect(state().singleRow).toBe(false);
    media.set(SINGLE_ROW, true);
    expect(state()).toMatchObject({ tier: 'hidden', singleRow: true });
    view.dispose();
    media.set(SINGLE_ROW, false);
    expect(state().singleRow).toBe(true);
  });

  it('窗口给迷你播放器用着时保持原来的档，还给完整界面后按当时的宽度重新定', () => {
    const { media, store, state, resize } = start();
    media.set(SINGLE_ROW, true);
    const full = store.get(miniWindowAtom);
    store.set(miniWindowAtom, { ...full, active: true, phase: 'entering' });
    resize('hidden');
    media.set(SINGLE_ROW, false);
    expect(state()).toMatchObject({ tier: 'wide', singleRow: true });
    resize('tight');
    store.set(miniWindowAtom, full);
    expect(state()).toMatchObject({ tier: 'tight', singleRow: false });
  });

  it('完全隐藏时悬停预览不改偏好；恢复停靠、跨档或导航会关闭预览', () => {
    const { view, prefs, store, state, resize, history } = start();
    view.peekOverlay();
    expect(state().overlay).toBe(false);
    prefs.toggleHidden();
    const saved = store.get(sidebarPrefsAtom);
    view.peekOverlay();
    expect(state()).toMatchObject({ overlay: true, peeking: true });
    expect(store.get(sidebarPrefsAtom)).toBe(saved);
    prefs.toggleHidden();
    expect(state()).toMatchObject({ overlay: false, peeking: false });
    prefs.toggleHidden();
    view.peekOverlay();
    resize('hidden');
    expect(state()).toMatchObject({ overlay: false, peeking: false });
    view.peekOverlay();
    history.navigate({ id: 'songs' });
    expect(state()).toMatchObject({ overlay: false, peeking: false });
    view.dispose();
  });

  it('极窄档点击把悬停预览留在屏幕上；中窄档图标栏露着时不预览，藏起来才预览，点击不开浮层', () => {
    const { view, prefs, state, resize } = start('hidden');
    view.peekOverlay();
    view.toggleOverlay();
    expect(state()).toMatchObject({ overlay: true, peeking: false });
    view.toggleOverlay();
    expect(state().overlay).toBe(false);
    resize('tight');
    view.peekOverlay();
    view.toggleOverlay();
    expect(state().overlay).toBe(false);
    prefs.toggleHidden();
    view.peekOverlay();
    expect(state()).toMatchObject({ overlay: true, peeking: true });
    view.toggleOverlay();
    expect(state()).toMatchObject({ overlay: true, peeking: true });
    view.dispose();
  });

  it('首帧之前就按视口宽度定档；没有 matchMedia 时恒为宽档', () => {
    expect(start('wide').state().tier).toBe('wide');
    expect(start('tight').state().tier).toBe('tight');
    expect(start('hidden').state().tier).toBe('hidden');
    const store = createStore();
    startSidebarPrefs(store, null);
    startNavHistory(store, { id: 'albums' });
    startSidebarView(store, null);
    expect(store.get(sidebarViewAtom).tier).toBe('wide');
  });

  it('点击展开的浮层只在极窄档；跨到别的档立刻关，跨回来不自己打开', () => {
    const { view, resize, state } = start('wide');
    view.toggleOverlay();
    expect(state().overlay).toBe(false);
    resize('tight');
    view.toggleOverlay();
    expect(state()).toMatchObject({ tier: 'tight', overlay: false });
    resize('hidden');
    view.toggleOverlay();
    expect(state()).toMatchObject({ tier: 'hidden', overlay: true });
    resize('tight');
    expect(state()).toMatchObject({ tier: 'tight', overlay: false });
    resize('hidden');
    view.toggleOverlay();
    resize('wide');
    expect(state()).toMatchObject({ tier: 'wide', overlay: false });
    resize('hidden');
    expect(state().overlay).toBe(false);
    view.toggleOverlay();
    view.toggleOverlay();
    expect(state().overlay).toBe(false);
  });

  it('跨档只改呈现，不写存档', () => {
    const { store, resize } = start('wide');
    const before = store.get(sidebarPrefsAtom);
    resize('tight');
    resize('hidden');
    resize('wide');
    expect(store.get(sidebarPrefsAtom)).toBe(before);
  });

  it('去了别的地点浮层就关；地点没变不关', () => {
    const { history, view, state } = start('hidden');
    view.toggleOverlay();
    history.navigate({ id: 'albums' });
    expect(state().overlay).toBe(true);
    history.navigate({ id: 'songs' });
    expect(state().overlay).toBe(false);
    view.toggleOverlay();
    view.closeOverlay();
    expect(state().overlay).toBe(false);
  });

  it('形态一变就亮起挪位标记，过一个挪位时长熄灭；只改宽度、窄档里切图标态都不算', () => {
    vi.useFakeTimers();
    const { prefs, resize, state } = start('wide');
    prefs.setShape({ rail: false, width: 300 });
    expect(state().shifting).toBe(false);
    prefs.toggleRail();
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS - 1);
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(1);
    expect(state().shifting).toBe(false);
    resize('tight');
    expect(state().shifting).toBe(false);
    prefs.toggleRail();
    expect(state().shifting).toBe(false);
    resize('wide');
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    resize('hidden');
    expect(state().shifting).toBe(true);
  });

  it('宽档与中窄档里隐藏、摆回都算换形态；极窄档里隐藏不改呈现，不亮挪位标记', () => {
    vi.useFakeTimers();
    const { prefs, resize, state } = start('wide');
    prefs.toggleHidden();
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    prefs.toggleHidden();
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    resize('tight');
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    prefs.toggleHidden();
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    prefs.toggleHidden();
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    resize('hidden');
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS);
    prefs.toggleHidden();
    expect(state().shifting).toBe(false);
  });

  it('连着换两次形态：从最后一次起再算一个挪位时长', () => {
    vi.useFakeTimers();
    const { prefs, state } = start('wide');
    prefs.toggleRail();
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS - 10);
    prefs.toggleRail();
    vi.advanceTimersByTime(SIDEBAR_SHIFT_MS - 1);
    expect(state().shifting).toBe(true);
    vi.advanceTimersByTime(1);
    expect(state().shifting).toBe(false);
  });

  it('释放之后不再跟窗口宽度与存档', () => {
    const { media, prefs, view, resize, state } = start('wide');
    view.dispose();
    expect(media.listenerCount(WIDE) + media.listenerCount(TIGHT)).toBe(0);
    resize('tight');
    prefs.toggleRail();
    expect(state()).toMatchObject({ tier: 'wide', shifting: false });
  });
});
