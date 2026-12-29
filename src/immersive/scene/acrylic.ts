import { tokens } from '@fluentui/react-components';
import {
  CAPSULE_FILTER,
  CAPSULE_GRAIN_LAYER,
  CAPSULE_SHADOW,
  CAPSULE_SOLID_FILL,
  capsuleTint,
  useCapsuleBarStyles,
} from '../../theme/capsuleMaterial.ts';
import { useSceneFrame } from './sceneContext.ts';

// 浮于内容上层的半透明条栏与面板复用胶囊材质规范（theme/capsuleMaterial.ts），对齐模糊、饱和度、着色与颗粒度；
// 面板内容含文本与候选卡，着色浓度提升至 60%；性能降级或减弱透明度时回退至 94% 不透明度纯色且不叠加噪点
export const ACRYLIC_FILTER = CAPSULE_FILTER;
export const ACRYLIC_SOLID_FILL = CAPSULE_SOLID_FILL;
export const ACRYLIC_SHADOW = CAPSULE_SHADOW;
export const ACRYLIC_GRAIN = CAPSULE_GRAIN_LAYER;
const PANEL_PERCENT = 60;
const SOLID_PERCENT = 94;
export const ACRYLIC_PANEL_TINT = capsuleTint(tokens.colorNeutralBackground1, PANEL_PERCENT);

/** 底色换成 `base` 后的面板着色与降级实底，浓度与上面两个相同 */
export function tintedPanel(base: string) {
  return { tint: capsuleTint(base, PANEL_PERCENT), solid: capsuleTint(base, SOLID_PERCENT) };
}

/** 条的表面：着色浅的 Acrylic；帧率守门判定背景扛不住（`frame.degraded`）后降成近实底 */
export function useBarSurface(): string {
  const classes = useCapsuleBarStyles();
  return useSceneFrame().degraded ? classes.solid : classes.bar;
}
