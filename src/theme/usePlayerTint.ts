import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { coverAccentEnabledAtom, coverProfileAtom } from './accentState.ts';
import { CAPSULE_SHADOW, CAPSULE_SOLID_FILL, useCapsuleBarStyles } from './capsuleMaterial.ts';
import { colorSchemeAtom } from './colorScheme.ts';
import { useKeyTrayVarStyles } from './keyTray.ts';
import type { CoverTone } from './coverPalette.ts';
import { playerBarDisplayAtom } from './playerBarDisplay.ts';
import { playerTintVars, TINT_CHROMA_MIN, type TintVariables } from './playerTint.ts';

/**
 * 播放器跟随的封面强调色：取正在播放封面的强调色（全局那一份，不看页内的局部覆盖）。
 * 封面没有色相或关了「封面取色」时为 null
 */
export function usePlayerAccent(): CoverTone | null {
  const enabled = useAtomValueRawSync(coverAccentEnabledAtom);
  const profile = useAtomValueRawSync(coverProfileAtom);
  const found = enabled ? (profile?.accent ?? null) : null;
  return found && found.chroma >= TINT_CHROMA_MIN ? found : null;
}

/**
 * 胶囊与 LCD 显示屏的主题色变量，取 `usePlayerAccent`；关了播放栏的取色时按没有强调色算，是单色。
 * 只管栏底、显示屏、文字与线；播放键照设置里的「主播放按钮」与全局强调色
 */
export function usePlayerTint(): TintVariables {
  const found = usePlayerAccent();
  const accent = useAtomValueRawSync(playerBarDisplayAtom).tint ? found : null;
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  return useMemo(() => playerTintVars(accent, scheme), [accent, scheme]);
}

/** 进度线换曲前后都是中性色，智能过渡按它决定线要不要换成下一首的颜色 */
const NEUTRAL_LINE: TintVariables = { '--line-neutral': '1' };

/**
 * 播放栏关了取色时悬浮栏的底：条栏的浅着色（主题根在背景模糊用得上时给 `--bg-capsule-bar`，否则是近实底）、
 * 条栏阴影，不画描边；上沿两端淡出的高光由 `edge` 类画
 */
const BAR_SURFACE: TintVariables = {
  '--bg-capsule': `var(--bg-capsule-bar, ${CAPSULE_SOLID_FILL})`,
  '--capsule-shadow': CAPSULE_SHADOW,
  '--capsule-stroke': 'transparent',
  ...NEUTRAL_LINE,
};

/**
 * 悬浮栏根上的取色与表面：`usePlayerTint` 之外，播放栏关了取色时底换成沉浸视图 Coverflow 播放栏的条栏亚克力，
 * `className` 是它的上沿高光
 */
export function useCapsuleTint() {
  const tint = usePlayerTint();
  const { edge } = useCapsuleBarStyles();
  const bar = !useAtomValueRawSync(playerBarDisplayAtom).tint;
  const style = useMemo(() => (bar ? { ...tint, ...BAR_SURFACE } : tint), [bar, tint]);
  return { style, className: bar ? edge : undefined };
}

/**
 * 顶部悬浮栏的取色：底与描边和两侧的胶囊键同料，本来就取强调色；播放栏关了取色时换成中性色，在播放栏根上重算一遍托盘的配色
 */
export function useOverheadTint(): { readonly style?: TintVariables; readonly className?: string } {
  const vars = useKeyTrayVarStyles();
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  if (useAtomValueRawSync(playerBarDisplayAtom).tint) return {};
  return { style: { ...playerTintVars(null, scheme), ...NEUTRAL_LINE }, className: vars[scheme] };
}
