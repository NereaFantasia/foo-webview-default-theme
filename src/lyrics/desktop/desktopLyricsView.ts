import type { BrandVariants } from '@fluentui/react-components';
import type { Translate } from '../../i18n/translate.ts';
import type { FontChoice } from '../../theme/fontStack.ts';
import type { DesktopLyricsProcess, DesktopLyricsView } from './desktopLyricsLink.ts';
import { translationFontSizeOf, type LyricsTextSize } from './desktopLyricsLayout.ts';
import type { DesktopLyricsPref } from './desktopLyricsPrefs.ts';

/** 已播放歌词高亮色取色阶 step 120，染色底板取色阶 step 30（设置页缺省值对齐该基准） */
export const DESKTOP_LYRICS_SUNG_STEP = 120;
export const DESKTOP_LYRICS_TINT_STEP = 30;

export interface DesktopLyricsViewInput {
  readonly pref: DesktopLyricsPref;
  /** 跟随主题与封面的强调色 ramp */
  readonly ramp: BrandVariants;
  readonly translate: Translate;
  readonly offset: number;
  readonly track: { readonly title: string; readonly album: string } | null;
  /** 主窗口在前台，且右侧卡或沉浸视图正显示歌词 */
  readonly shown: boolean;
  /** 「更多」菜单开着 */
  readonly menu: boolean;
  readonly process: DesktopLyricsProcess;
  /** 界面字体：弹窗是另一个页面，读不到主窗口的偏好 */
  readonly font: FontChoice;
}

/** 某种形态下文字有多大、有哪几条，窗口的尺寸由它们算出 */
export function lyricsTextSizeOf(
  pref: DesktopLyricsPref,
  mode: DesktopLyricsPref['mode'] = pref.mode,
): LyricsTextSize {
  const fontSize = pref.fontSizes[mode];
  return {
    mode,
    fontSize,
    translationFontSize: pref.translationSize ?? translationFontSizeOf(fontSize, mode),
    showTranslation: pref.showTranslation,
    showRomanization: pref.showRomanization,
  };
}

/** 把偏好与主窗口此刻的状态拼成下发给弹窗的显示参数；弹窗不带语言包，文案在这里译好 */
export function desktopLyricsViewOf({
  pref: p,
  ramp,
  translate: t,
  offset,
  track,
  shown,
  menu,
  process,
  font,
}: DesktopLyricsViewInput): DesktopLyricsView {
  const accent = ramp[DESKTOP_LYRICS_SUNG_STEP];
  return {
    ...lyricsTextSizeOf(p),
    labels: {
      previous: t('player.previous'),
      play: t('player.play'),
      pause: t('player.pause'),
      next: t('player.next'),
      earlier: t('lyrics.earlier'),
      later: t('lyrics.later'),
      resetTime: t('lyrics.resetTime'),
      smaller: t('desktopLyrics.smaller'),
      larger: t('desktopLyrics.larger'),
      lock: t('desktopLyrics.lock'),
      unlock: t('desktopLyrics.unlock'),
      more: t('common.more'),
      close: t('desktopLyrics.close'),
    },
    locked: p.locked,
    align: p.align,
    singleMotion: p.singleMotion,
    multiMotion: p.multiMotion,
    multilineSize: p.multilineSize,
    singleWidth: p.singleWidth,
    font: p.fontFamily,
    fontWeight: p.fontWeight,
    uiFont: font.latin,
    cjkFont: font.cjk,
    sung: p.palette === 'white' ? null : p.palette === 'custom' ? p.sungColor || accent : accent,
    unsung: p.palette === 'custom' ? p.unsungColor || null : null,
    tint: p.plateTint ? ramp[DESKTOP_LYRICS_TINT_STEP] : null,
    plate: p.backgrounds[p.mode] === 'plate',
    plateOpacity: p.plateOpacity,
    glow: p.glowColor || null,
    offset,
    // 透明背景下没有文字的窗口看不见也点不到，没有曲目时用功能名占住
    title: track?.title || t('desktopLyrics.title'),
    album: track?.album ?? '',
    hidden: p.autoHide && shown,
    menu,
    process,
  };
}
