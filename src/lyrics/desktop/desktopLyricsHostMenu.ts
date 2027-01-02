import {
  ArrowDown16Regular,
  Blur16Regular,
  Checkmark16Regular,
  ColorBackground20Regular,
  LocalLanguage16Regular,
  LockClosed16Regular,
  Settings16Regular,
  SlideTransition20Regular,
  Subtitles16Regular,
  TextAlignCenter16Regular,
  TextLineSpacing16Regular,
  Timer16Regular,
  Translate16Regular,
  type FluentIcon,
} from '@fluentui/react-icons';
import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import type { Translate } from '../../i18n/translate.ts';
import type { Store } from '../../kit/store.ts';
import type { TrayIconSvg } from '../../playback/trayMenu.ts';
import { trayMenuCss, trayMenuLookOf } from '../../playback/trayMenuStyle.ts';
import { stepOffset } from '../lyricsOffset.ts';
import {
  DESKTOP_LYRICS_ALIGNS,
  DESKTOP_LYRICS_BACKGROUNDS,
  DESKTOP_LYRICS_MODES,
  DESKTOP_LYRICS_MOTIONS,
  type DesktopLyricsMode,
  type DesktopLyricsPref,
} from './desktopLyricsPrefs.ts';

export interface DesktopLyricsMenuFace {
  readonly menu: Pick<typeof fb.menu, 'popup'>;
}

type MenuItem = Parameters<DesktopLyricsMenuFace['menu']['popup']>[0][number];

export interface DesktopLyricsMenuInput {
  readonly pref: DesktopLyricsPref;
  /** 歌词的播放校正，秒 */
  readonly offset: number;
  readonly t: Translate;
  readonly icon: (icon: FluentIcon) => TrayIconSvg | undefined;
  update(patch: Partial<DesktopLyricsPref>): void;
  setMode(mode: DesktopLyricsMode): void;
  setLocked(locked: boolean): void;
  setOffset(seconds: number): void;
  resetPosition(): void;
  openSettings(): void;
}

/** 时间校正每次挪多少，秒。菜单选一次就收起，所以给一档大的 */
const OFFSET_STEPS = [0.5, 0.1] as const;
const SEPARATOR: MenuItem = { type: 'separator' };

/**
 * 桌面歌词窗口的菜单，由宿主弹出，可以伸到窗口外面；样式与托盘菜单共用一份。
 * `at` 是菜单左上角的屏幕坐标，物理像素，null 时弹在指针处。菜单收起、所选的命令执行后兑现
 */
export async function openDesktopLyricsMenu(
  store: Store,
  input: DesktopLyricsMenuInput,
  at: { readonly x: number; readonly y: number } | null,
  host: DesktopLyricsMenuFace,
): Promise<void> {
  const { pref, offset, t, icon, update } = input;
  const { mode, multiMotion } = pref;
  const actions = new Map<string, () => void>();
  const item = (id: string, label: string, run: () => void, look: MenuItem = {}): MenuItem => {
    actions.set(id, run);
    return { id, label, ...look };
  };
  const toggle = (id: string, label: string, mark: FluentIcon, on: boolean, run: () => void) =>
    item(id, label, run, { iconSvg: icon(on ? Checkmark16Regular : mark), checked: on });
  /** 几选一的子菜单 */
  const choice = <T extends string>(
    id: string,
    label: string,
    mark: FluentIcon,
    values: readonly T[],
    value: T,
    name: (value: T) => string,
    pick: (value: T) => void,
  ): MenuItem => ({
    label,
    iconSvg: icon(mark),
    submenu: values.map((one) =>
      item(`${id}:${one}`, name(one), () => pick(one), { checked: one === value }),
    ),
  });
  const shift = (delta: number) => () => input.setOffset(stepOffset(offset, delta));
  const items: MenuItem[] = [
    ...DESKTOP_LYRICS_MODES.map((one) =>
      toggle(
        `mode:${one}`,
        t(`desktopLyrics.mode.${one}`),
        one === 'single' ? Subtitles16Regular : TextLineSpacing16Regular,
        one === mode,
        () => input.setMode(one),
      ),
    ),
    SEPARATOR,
    choice(
      'background',
      t('desktopLyrics.background'),
      ColorBackground20Regular,
      DESKTOP_LYRICS_BACKGROUNDS,
      pref.backgrounds[mode],
      (value) => t(`desktopLyrics.background.${value}`),
      (value) => update({ backgrounds: { ...pref.backgrounds, [mode]: value } }),
    ),
    choice(
      'align',
      t('desktopLyrics.align'),
      TextAlignCenter16Regular,
      DESKTOP_LYRICS_ALIGNS,
      pref.align,
      (value) => t(`desktopLyrics.align.${value}`),
      (align) => update({ align }),
    ),
    mode === 'single'
      ? choice(
          'motion',
          t('desktopLyrics.motion'),
          SlideTransition20Regular,
          DESKTOP_LYRICS_MOTIONS,
          pref.singleMotion,
          (value) => t(`immersive.focus.motion.${value}`),
          (singleMotion) => update({ singleMotion }),
        )
      : toggle('blur', t('lyrics.blur'), Blur16Regular, multiMotion.blur, () =>
          update({ multiMotion: { ...multiMotion, blur: !multiMotion.blur } }),
        ),
    toggle(
      'translation',
      t('desktopLyrics.showTranslation'),
      Translate16Regular,
      pref.showTranslation,
      () => update({ showTranslation: !pref.showTranslation }),
    ),
    toggle(
      'romanization',
      t('desktopLyrics.showRomanization'),
      LocalLanguage16Regular,
      pref.showRomanization,
      () => update({ showRomanization: !pref.showRomanization }),
    ),
    SEPARATOR,
    {
      label: t('lyrics.timing'),
      iconSvg: icon(Timer16Regular),
      submenu: [
        ...OFFSET_STEPS.map((step) =>
          item(`earlier:${step}`, t('lyrics.earlierBy', { seconds: String(step) }), shift(-step)),
        ),
        ...[...OFFSET_STEPS]
          .reverse()
          .map((step) =>
            item(`later:${step}`, t('lyrics.laterBy', { seconds: String(step) }), shift(step)),
          ),
        SEPARATOR,
        item('resetTime', t('lyrics.resetTime'), () => input.setOffset(0), {
          enabled: offset !== 0,
        }),
      ],
    },
    item('recenter', t('desktopLyrics.recenter'), () => input.resetPosition(), {
      iconSvg: icon(ArrowDown16Regular),
    }),
    item('lock', t('desktopLyrics.lock'), () => input.setLocked(true), {
      iconSvg: icon(LockClosed16Regular),
    }),
    SEPARATOR,
    item('settings', t('desktopLyrics.settings'), () => input.openSettings(), {
      iconSvg: icon(Settings16Regular),
    }),
  ];
  const look = trayMenuLookOf(store);
  const picked = await settle(() =>
    host.menu.popup(items, at ?? undefined, {
      windowModel: 'contentSized',
      backdrop: look.acrylic ? 'acrylic' : 'none',
      backdropDarkMode: look.dark,
      css: trayMenuCss(look),
      cssReplace: true,
    }),
  );
  if (picked) actions.get(picked)?.();
}
