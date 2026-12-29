import { atom, type Atom } from 'jotai/vanilla';
import { globalAccentToneAtom } from './accentState.ts';
import { backdropSolidAtom } from './backdrop.ts';
import { backgroundAppearanceAtom, tintedSurface } from './background/backgroundAppearance.ts';
import { themeBackgroundTintAtom } from './background/themeBackground.ts';
import {
  backgroundCoverAtom,
  backgroundSourceAtom,
  backgroundTransportAtom,
} from './background/windowBackground.ts';
import { colorSchemeAtom } from './colorScheme.ts';
import type { CoverTone } from './coverPalette.ts';
import { surfaceTintAtom } from './surfaceTint.ts';
import { themeFor } from './themes.ts';

export interface WindowSurface {
  /** 窗口背景由页面自己画（封面、图片、流动），不用系统材质 */
  readonly drawn: boolean;
  /** 没有系统材质，窗口底是按强调色染过的纯色 */
  readonly themed: boolean;
  /** 染色取的颜色，不染色时为 null */
  readonly tone: CoverTone | null;
  /** 染色的浓度与饱和度，百分比 */
  readonly tint: number;
  readonly saturation: number;
  /** 覆盖面板与菜单的不透明底色，字面的颜色，不含 CSS 变量，主窗口以外的文档也能直接用 */
  readonly panelBackground: string;
  readonly menuBackground: string;
}

export const windowSurfaceAtom: Atom<WindowSurface> = atom((get) => {
  const scheme = get(colorSchemeAtom);
  const source = get(backgroundSourceAtom);
  const appearance = get(backgroundAppearanceAtom);
  const cover = get(backgroundCoverAtom);
  const drawn = source !== 'material';
  const themed = get(backdropSolidAtom) && !drawn;
  const profile = get(backgroundTransportAtom) === 'stopped' ? null : cover.profile;
  const tone = themed
    ? get(globalAccentToneAtom)
    : (source === 'palette' || source === 'cover') && cover.url
      ? (profile?.dominant ?? null)
      : null;
  const tint = themed ? get(themeBackgroundTintAtom) : appearance.tint;
  const saturation = themed ? 100 : appearance.saturation;
  const theme = themeFor(scheme);
  const neutral =
    (drawn || themed) && scheme === 'dark'
      ? theme.colorNeutralBackground3
      : theme.colorNeutralBackground1;
  const tinted = tintedSurface(neutral, tone, scheme, { tint, saturation });
  const { panels, menus } = get(surfaceTintAtom);
  return {
    drawn,
    themed,
    tone,
    tint,
    saturation,
    panelBackground: panels ? tinted : neutral,
    menuBackground: menus ? tinted : neutral,
  };
});

/** 菜单的不透明底色。主窗口的菜单与宿主弹出的菜单共用 */
export const menuBackgroundAtom: Atom<string> = atom(
  (get) => get(windowSurfaceAtom).menuBackground,
);
