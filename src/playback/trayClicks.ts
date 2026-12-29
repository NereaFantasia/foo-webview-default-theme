import type { fb } from 'foo-webview-sdk/bridge';
import type { Atom } from 'jotai/vanilla';
import { defineLocalPref, storedRecord } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';

type TrayAction = Parameters<typeof fb.tray.setClickAction>[0];

/** 三种点击都可以选的动作，由宿主执行，页面挂起时也有效 */
const COMMON = [
  'toggleMainWindow',
  'showMainWindow',
  'play-pause',
  'previous',
  'next',
  'toggle-mute',
] as const satisfies readonly TrayAction[];

/** 点击托盘图标的几种方式与各自可选的动作。`followClick` 是执行一次单击的动作 */
export const TRAY_CLICK_ACTIONS = {
  click: COMMON,
  doubleClick: ['followClick', ...COMMON],
  middleClick: ['none', ...COMMON],
} as const satisfies Readonly<Record<string, readonly TrayAction[]>>;

export type TrayGesture = keyof typeof TRAY_CLICK_ACTIONS;
export type TrayClickAction = (typeof TRAY_CLICK_ACTIONS)[TrayGesture][number];
export type TrayClicks = {
  readonly [G in TrayGesture]: (typeof TRAY_CLICK_ACTIONS)[G][number];
};

export const TRAY_CLICKS_KEY = 'default-theme.tray-clicks.v1';

const DEFAULTS: TrayClicks = {
  click: 'toggleMainWindow',
  doubleClick: 'followClick',
  middleClick: 'play-pause',
};

const pref = defineLocalPref<TrayClicks>({
  key: TRAY_CLICKS_KEY,
  fallback: DEFAULTS,
  parse(raw) {
    const saved = storedRecord(raw);
    const read = <G extends TrayGesture>(gesture: G, actions: readonly TrayClicks[G][]) =>
      actions.find((action) => action === saved[gesture]) ?? DEFAULTS[gesture];
    return {
      click: read('click', TRAY_CLICK_ACTIONS.click),
      doubleClick: read('doubleClick', TRAY_CLICK_ACTIONS.doubleClick),
      middleClick: read('middleClick', TRAY_CLICK_ACTIONS.middleClick),
    };
  },
  format: (value) => JSON.stringify(value),
});

export const trayClicksAtom: Atom<TrayClicks> = pref.atom;
export const loadTrayClicks = pref.load;

export function chooseTrayClick<G extends TrayGesture>(
  store: Store,
  gesture: G,
  action: TrayClicks[G],
): void {
  pref.set(store, { ...store.get(pref.atom), [gesture]: action });
}
