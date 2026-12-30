import {
  DialogSurface as FluentDialogSurface,
  makeStyles,
  mergeClasses,
  slot,
  tokens,
} from '@fluentui/react-components';
import type { ComponentProps } from 'react';
import { useFloatSurface } from './MenuSurface.tsx';

const TRANSLUCENT =
  '@media (forced-colors: none) and (prefers-reduced-transparency: no-preference)';

const useStyles = makeStyles({
  // 底下是封面墙时第三级文字色的对比度不足 4.5，次要文字一律提到第二级
  surface: {
    [TRANSLUCENT]: {
      '--colorNeutralForeground3': tokens.colorNeutralForeground2,
      '--colorNeutralForeground4': tokens.colorNeutralForeground2,
      '--text-secondary': tokens.colorNeutralForeground2,
      '--text-muted': tokens.colorNeutralForeground2,
    },
  },
  // 对话框的底是半透明的，背后只压暗到平常的一半，颜色才透得上来
  backdrop: {
    [TRANSLUCENT]: {
      backgroundColor: `color-mix(in srgb, ${tokens.colorBackgroundOverlay} 50%, transparent)`,
    },
  },
});

/**
 * 对话框的弹出层，配 `motion/Surfaces.tsx` 的 `Dialog`。底与菜单、通知是同一种半透明模糊的材质，减弱透明度时是实底。
 * 里面不要再铺实色底，会露出色块
 */
export function DialogSurface({
  className,
  style,
  backdrop,
  ...props
}: ComponentProps<typeof FluentDialogSurface>) {
  const classes = useStyles();
  const surface = useFloatSurface();
  const shade = slot.resolveShorthand(backdrop);
  return (
    <FluentDialogSurface
      {...props}
      className={mergeClasses(surface.className, classes.surface, className)}
      style={{ ...surface.style, ...style }}
      backdrop={
        shade === null
          ? null
          : { ...shade, className: mergeClasses(classes.backdrop, shade?.className) }
      }
    />
  );
}
