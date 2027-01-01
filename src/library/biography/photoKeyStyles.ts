import { makeStyles, tokens } from '@fluentui/react-components';

const WHITE = tokens.colorNeutralForegroundStaticInverted;
const white = (percent: number) => `color-mix(in srgb, ${WHITE} ${percent}%, transparent)`;
const state = (percent: number) => ({
  color: WHITE,
  backgroundColor: white(percent),
  '& .fui-Button__icon': { color: WHITE },
});

/** 照片查看器里的键：查看器的底固定为近黑，键用白色图标与半透明白底，深浅两档相同。用在 `subtle` 外观的圆形键上 */
export const usePhotoKeyStyles = makeStyles({
  key: {
    flexShrink: 0,
    '@media (forced-colors: none)': {
      ...state(12),
      ':hover': state(18),
      ':hover:active,:active:focus-visible': state(18),
      ':disabled': {
        color: white(36),
        backgroundColor: white(4),
        '& .fui-Button__icon': { color: white(36) },
      },
    },
  },
});
