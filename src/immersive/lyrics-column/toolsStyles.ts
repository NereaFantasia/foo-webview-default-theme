import { makeStyles, tokens } from '@fluentui/react-components';
import { roleVar } from '../../theme/roles.ts';

/** 沉浸视图歌词搜索的返回键与输入框，以及面板里的滑块对 Fluent 样式的覆盖。键 28 见方、圆角 8，图标 18 */
export const useToolsStyles = makeStyles({
  key: {
    minWidth: '28px',
    width: '28px',
    height: '28px',
    padding: '0',
    borderRadius: tokens.borderRadiusXLarge,
    color: roleVar('text-secondary'),
    '& .fui-Button__icon': { width: '18px', height: '18px', fontSize: '18px' },
    '& svg': { width: '18px', height: '18px' },
  },
  // 搜索框占满旁边那颗键以外的宽度，不受 Fluent 缺省的 468px 上限
  query: { flex: '1 1 0', minWidth: 0, maxWidth: 'none' },
  // 滑块可以收到比 Fluent 缺省的最小宽度更窄；并禁用轨道分段刻度背景
  slider: {
    minWidth: '0',
    '& .fui-Slider__rail::before': { backgroundImage: 'none' },
    '@media (forced-colors: active)': {
      '& .fui-Slider__rail::before': { backgroundImage: 'none' },
    },
  },
});
