import { makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { DEFAULT_FONT_CHOICE, menuFontStack } from './fontStack.ts';
import { TOP_HIGHLIGHT } from './keyTray.ts';
import { roleVar } from './roles.ts';

/** 子菜单盖住上一级多宽，CSS 像素；父项的底色离菜单边也是这么宽，因此不会被盖住 */
export const MENU_OVERLAP = 4;
// 主题根把用户选的字体算进 `--menu-font-family`，挂在 Portal 里的浮层也读得到；没有时取默认栈
const SURFACE_FONT_FAMILY = `var(--menu-font-family, ${menuFontStack(DEFAULT_FONT_CHOICE)})`;

/** 选中底与侧边栏一样：前景色的 14% 叠在底上，两档都比悬停显眼 */
const SELECTED_FILL = `color-mix(in oklab, ${tokens.colorNeutralForeground1} 14%, transparent)`;
/** 单选的项：菜单的单选项与单选下拉的选项。多选下拉的选项角色是 `menuitemcheckbox`，不在其内 */
const PICK = ['[role="menuitemradio"]', '[role="option"]'];
const PICKED = [
  '[role="menuitemradio"][aria-checked="true"]',
  '[role="option"][aria-selected="true"]',
];
/** 占用行首那一列的两种情形。逐条写选择器：Griffel 把 `:has()` 括号里的逗号也当成分隔，写在一起后一半不生效 */
const LEADING = ['.fui-MenuItem__icon', '[role="menuitemcheckbox"]'];
/** 行首空着的项的文字 */
const BLANK =
  '[role^="menuitem"]:not([role="menuitemcheckbox"]):not(:has(> .fui-MenuItem__icon)) > .fui-MenuItem__content';
/** 一行拆成两半时左边的命令与右边的展开键 */
const SPLIT_COMMAND = '& .fui-MenuSplitGroup > [role^="menuitem"]:nth-of-type(1)';
const SPLIT_EXPAND = '& .fui-MenuSplitGroup > [role^="menuitem"]:nth-of-type(2)';
const each = (selectors: readonly string[], suffix = '') =>
  selectors.map((selector) => `& ${selector}${suffix}`).join(', ');

export const useMenuStyles = makeStyles({
  typography: {
    '--fontFamilyBase': SURFACE_FONT_FAMILY,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    borderRadius: tokens.borderRadiusXLarge,
  },
  items: {
    padding: `${tokens.spacingVerticalXXS} 0`,
    rowGap: 0,
    '& .fui-MenuList': { rowGap: 0 },
    // 行高 32，底色只画里面的 28 高。四周让出的一圈是透明边框，仍属于这一行，指针在两行之间不会落空
    '& [role^="menuitem"], & [role="option"]': {
      boxSizing: 'border-box',
      minHeight: '32px',
      fontSize: tokens.fontSizeBase300,
      lineHeight: tokens.lineHeightBase300,
      flexShrink: 0,
      maxWidth: 'none',
      padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
      ...shorthands.borderWidth(tokens.strokeWidthThick, tokens.strokeWidthThickest),
      ...shorthands.borderStyle('solid'),
      ...shorthands.borderColor('transparent'),
      backgroundClip: 'padding-box',
      borderRadius: `${tokens.borderRadiusXLarge} / ${tokens.borderRadiusLarge}`,
      columnGap: tokens.spacingHorizontalM,
      alignItems: 'center',
      '@media (forced-colors: active)': shorthands.borderColor('Canvas'),
    },
    // 命令与右侧的展开键合成一行：两半的底各有四个圆角，中间隔着展开键左侧的透明边框。命令右侧没有边框，圆角另取
    // 才与左侧一样。展开键连边框宽 44px，在 125% 等缩放下占整数个设备像素，否则箭头发虚
    [SPLIT_COMMAND]: {
      borderRightWidth: 0,
      borderTopRightRadius: `${tokens.borderRadiusMedium} ${tokens.borderRadiusLarge}`,
      borderBottomRightRadius: `${tokens.borderRadiusMedium} ${tokens.borderRadiusLarge}`,
    },
    [SPLIT_EXPAND]: {
      position: 'relative',
      borderTopLeftRadius: `${tokens.borderRadiusXLarge} ${tokens.borderRadiusLarge}`,
      borderBottomLeftRadius: `${tokens.borderRadiusXLarge} ${tokens.borderRadiusLarge}`,
      paddingLeft: tokens.spacingHorizontalM,
      '::before': {
        position: 'absolute',
        top: 'calc(50% - 8px)',
        left: 0,
        height: '16px',
        backgroundColor: roleVar('line'),
      },
    },
    // 任一半有底时不画中间的竖线
    [`& .fui-MenuSplitGroup:hover > .fui-MenuItem::before, & .fui-MenuSplitGroup:focus-within > .fui-MenuItem::before, ${SPLIT_EXPAND}[aria-expanded="true"]::before`]:
      { visibility: 'hidden' },
    // 子菜单开着的一项用悬停底标出，不画焦点框
    '& [role="menuitem"][aria-expanded="true"]': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      '::after': { display: 'none' },
    },
    '& .fui-MenuItem__content': { paddingLeft: 0, paddingRight: 0 },
    '& .fui-MenuItem__icon': { width: '16px', height: '20px', fontSize: tokens.fontSizeBase400 },
    '& .fui-MenuItem__icon svg': { width: '16px', height: '16px' },
    // 行首只有一列，放图标或开关项的勾，两者不同时出现。菜单里有项用到这一列时，其余的项空出来，各项文字左缘对齐
    '& [role="menuitem"] > .fui-MenuItem__checkmark': { display: 'none' },
    [LEADING.map((lead) => `& [data-menu-content]:has(${lead}) ${BLANK}`).join(', ')]: {
      paddingLeft: `calc(${tokens.fontSizeBase400} + ${tokens.spacingHorizontalM})`,
    },
    '& .fui-MenuItem__submenuIndicator': {
      width: '12px',
      height: '20px',
      fontSize: tokens.fontSizeBase200,
    },
    '& .fui-MenuItem__submenuIndicator svg': { width: '12px', height: '12px' },
    '& .fui-MenuItem__checkmark': { marginTop: 0 },
    '& .fui-MenuItem__secondaryContent': {
      paddingLeft: 0,
      paddingRight: 0,
      marginLeft: tokens.spacingHorizontalM,
      fontSize: tokens.fontSizeBase200,
      lineHeight: tokens.lineHeightBase300,
    },
    // 底是半透明的，压在亮的画面上时次要文字要取第二级前景色才看得清；置灰的项不改
    '& [role^="menuitem"]:not([aria-disabled="true"]) > .fui-MenuItem__secondaryContent': {
      color: tokens.colorNeutralForeground2,
    },
    '& .fui-MenuDivider': { margin: `${tokens.spacingVerticalXXS} 0` },
    '& .fui-MenuGroupHeader': {
      height: 'auto',
      padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalL} ${tokens.spacingVerticalXXS}`,
      fontSize: tokens.fontSizeBase200,
      lineHeight: tokens.lineHeightBase200,
      color: tokens.colorNeutralForeground2,
      fontWeight: tokens.fontWeightRegular,
    },
    '& .fui-Option__checkIcon': { marginLeft: 0, marginRight: 0, fontSize: tokens.fontSizeBase400 },
    // 单选的选中项不出对勾，照侧边栏画浅底与左侧强调色竖条；对勾留给可多选的开关项。悬停与按下的底照旧，选中项上也看得出
    '& [role="menuitemradio"] .fui-MenuItem__checkmark, & [role="option"] .fui-Option__checkIcon': {
      display: 'none',
    },
    [each(PICK)]: { position: 'relative' },
    [each(PICKED)]: {
      '@media (forced-colors: none)': {
        backgroundImage: `linear-gradient(${SELECTED_FILL}, ${SELECTED_FILL})`,
      },
    },
    [each(PICKED, '::before')]: {
      content: '""',
      position: 'absolute',
      top: 'calc(50% - 8px)',
      left: 0,
      width: '3px',
      height: '16px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandForeground1,
      // 强制颜色下底色会被系统换掉，竖条是唯一的选中标记，改取系统高亮色
      '@media (forced-colors: active)': { forcedColorAdjust: 'none', backgroundColor: 'Highlight' },
    },
    '@media (forced-colors: none)': {
      '& .fui-MenuDivider': { borderBottomColor: roleVar('line') },
      '& [role^="menuitem"]:not([aria-disabled="true"])': {
        color: tokens.colorNeutralForeground1,
        '& .fui-MenuItem__icon': { color: tokens.colorNeutralForeground1 },
        '& .fui-MenuItem__checkmark': { color: tokens.colorBrandForeground1 },
      },
    },
  },
  root: {
    '--menu-reveal-direction': '-1',
    '--menu-reveal-origin': 'top',
    '&[data-popper-placement^="top"], &[data-popper-placement="left-end"], &[data-popper-placement="right-end"]':
      {
        '--menu-reveal-direction': '1',
        '--menu-reveal-origin': 'bottom',
      },
    display: 'flex',
    flexDirection: 'column',
    minWidth: '180px',
    padding: 0,
    ...shorthands.borderWidth(0),
    backgroundColor: 'transparent',
    boxShadow: 'none',
    overflow: 'visible',
  },
  backplate: {
    transformOrigin: 'center var(--menu-reveal-origin, top)',
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    borderRadius: tokens.borderRadiusXLarge,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStrokeAlpha}`,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow16,
    // 上沿的高光与浮起的键同一种画法
    '::before': {
      ...TOP_HIGHLIGHT,
      zIndex: 0,
      boxShadow: `inset 0 ${tokens.strokeWidthThin} 0 color-mix(in srgb, ${tokens.colorNeutralForegroundStaticInverted} 22%, transparent)`,
    },
    '@media (forced-colors: active)': {
      backgroundColor: 'Canvas',
      ...shorthands.borderColor('CanvasText'),
      boxShadow: 'none',
    },
  },
  viewport: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    minHeight: 0,
  },
  content: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    minHeight: 0,
    padding: `${tokens.spacingVerticalXXS} 0`,
  },
});
