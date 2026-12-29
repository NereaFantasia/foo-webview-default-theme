import { makeStyles, tokens } from '@fluentui/react-components';
import { SCROLLBAR_STYLES } from '../../theme/scrollbarStyles.ts';

export const useContextMenuStyles = makeStyles({
  surface: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    width: 'max-content',
    overflow: 'hidden',
    padding: tokens.spacingVerticalXS,
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: tokens.borderRadiusXLarge,
  },
  list: {
    minWidth: 0,
    minHeight: 0,
    overflowY: 'auto',
    overflowX: 'hidden',
    overscrollBehavior: 'contain',
    scrollbarGutter: 'auto',
    flex: '1 1 auto',
    // 局部主题的Portal不带外层Provider类，滚动区直接应用共用样式
    ...SCROLLBAR_STYLES,
    // 菜单项的焦点环收进项内：Fluent 缺省把它画在项外 2px，滚动区的裁切线紧贴项的左缘与首末项的上下缘，会截去一部分
    '& [role^="menuitem"][data-fui-focus-visible]::after, & [role="option"][data-fui-focus-visible]::after':
      { top: 0, right: 0, bottom: 0, left: 0 },
  },
  content: {
    minWidth: 0,
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
  },
  // 名称后带徽章的条目：徽章与名称的行居中对齐
  labelled: {
    display: 'inline-flex',
    alignItems: 'center',
    columnGap: tokens.spacingHorizontalS,
    minWidth: 0,
  },
  secondary: {
    flexShrink: 0,
    maxWidth: '40%',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
  },
  trailing: { display: 'flex', alignItems: 'center', columnGap: tokens.spacingHorizontalXS },
  back: {
    flexShrink: 0,
    justifyContent: 'flex-start',
    marginBottom: tokens.spacingVerticalXS,
  },
});
