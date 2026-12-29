import { makeStyles, tokens } from '@fluentui/react-components';
import { createContext } from 'react';

/**
 * 底部通栏与大档胶囊里 36 见方的键：图标按 1.1 倍放大（20 → 22），线条同比加粗。`large` 的静息色取 Fluent
 * subtle 按钮的缺省前景色，悬停与按下沿用 Fluent 的变化
 */
export const usePlayerKeyStyles = makeStyles({
  large: {
    minWidth: '36px',
    width: '36px',
    height: '36px',
    padding: '0',
    color: tokens.colorNeutralForeground2,
    '& .fui-Button__icon': { scale: '1.1' },
  },
});

/** 为 true 时，子树里不带 `large` 开关的键（如视频入口）也按大档的键渲染 */
export const LargePlayerKeysContext = createContext(false);
