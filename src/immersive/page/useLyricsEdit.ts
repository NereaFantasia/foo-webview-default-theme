import { useAtomValueRawSync } from 'jotai/react';
import { useService } from '../../kit/useService.ts';
import {
  lyricsDisplayKey,
  parseLyricsViewAppearance,
  type LyricsViewAppearance,
} from '../../lyrics/lyricsDisplay.ts';
import { lyricsMotionKey } from '../../lyrics/lyricsMotion.ts';

/** 编辑面板「歌词」内页读写的偏好，与设置页的「沉浸视图歌词」是同一份 */
export function useLyricsEdit() {
  const display = useService(lyricsDisplayKey);
  const motion = useService(lyricsMotionKey);
  return {
    view: useAtomValueRawSync(display.views.immersive),
    shown: useAtomValueRawSync(display.displays.immersive),
    preset: useAtomValueRawSync(motion.views.immersive.pref).preset,
    blur: useAtomValueRawSync(motion.views.immersive.motion).blur,
    set: (patch: Partial<LyricsViewAppearance>) => void display.updateView('immersive', patch),
    setBlur: (blur: boolean) => motion.customize({ blur }, 'immersive'),
  };
}

const D = parseLyricsViewAppearance(null, 'immersive');
/** 各版式共用的字体几项的缺省值 */
export const LYRICS_FONT_DEFAULTS = {
  fontSource: D.fontSource,
  fontFamily: D.fontFamily,
  fontWeight: D.fontWeight,
} satisfies Partial<LyricsViewAppearance>;
/** 滚动歌词的「歌词」内页各项的缺省值，「恢复默认」只写这几项 */
export const LYRICS_EDIT_DEFAULTS = {
  ...LYRICS_FONT_DEFAULTS,
  restFade: D.restFade,
  translationFade: D.translationFade,
  backdropDim: D.backdropDim,
  translationFontSize: D.translationFontSize,
  positionMode: D.positionMode,
  alignPosition: D.alignPosition,
} satisfies Partial<LyricsViewAppearance>;

export function lyricsChanged(
  view: LyricsViewAppearance,
  defaults: Partial<LyricsViewAppearance>,
): boolean {
  return Object.entries(defaults).some(([key, value]) => Reflect.get(view, key) !== value);
}
