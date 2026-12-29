import { makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { roleVar } from './roles.ts';

// Input 和 Dropdown 把禁用标记放在直接子槽；按钮把它放在根节点。
// `makeStyles` 按逗号拆选择器，括号里的也拆，第二项起会变成后代选择器，所以每个条件单独写一个 `:not()`
export const ENABLED_CONTROL =
  '&:not(:disabled):not([aria-disabled="true"]):not(:has(> :disabled))';
const CONTROL_STATES = {
  ':hover': { backgroundColor: roleVar('state-hover') },
  ':active': { backgroundColor: roleVar('state-pressed') },
  ':hover:active,:active:focus-visible': { backgroundColor: roleVar('state-pressed') },
};
// SpinButton 的增减键是根节点里的两个子按钮，Fluent 给它们的悬停、按下是不透明的 Subtle 底
const SPIN_BUTTON_STATES = Object.fromEntries(
  ['increment', 'decrement'].flatMap((name) => [
    [`& .fui-SpinButton__${name}Button:enabled:hover`, { backgroundColor: roleVar('state-hover') }],
    [
      `& .fui-SpinButton__${name}Button:enabled:active`,
      { backgroundColor: roleVar('state-pressed') },
    ],
  ]),
);
// 禁用态的 Fluent 缺省底（colorNeutralBackgroundDisabled）也是不透明灰；文字与描边仍用它的禁用色，只把底换成一层更淡的前景色
const DISABLED_CONTROL = '&:disabled, &[aria-disabled="true"], &:has(> :disabled)';
const DISABLED_FILL = `color-mix(in srgb, ${tokens.colorNeutralForeground1} 4%, transparent)`;
const DISABLED_STATES = {
  backgroundColor: DISABLED_FILL,
  ':hover': { backgroundColor: DISABLED_FILL },
  ':hover:active,:active:focus-visible': { backgroundColor: DISABLED_FILL },
};
const FIELD_BORDER = {
  '&:not([aria-invalid="true"]):not(:has(> [aria-invalid="true"]))': {
    ...shorthands.borderColor(tokens.colorNeutralStrokeAlpha),
  },
};

/** 查找框的一圈描边加上沿的内阴影，画在盒子里面，不占边框 */
const wellEdge = (width: string, color: string) =>
  `inset 0 0 0 ${width} ${color}, inset 0 1px 2px ${tokens.colorNeutralShadowAmbient}`;
const WELL_HOVER = `color-mix(in srgb, ${tokens.colorNeutralForeground1} 4%, transparent)`;
const WELL_FOCUS_WIDTH = '1.5px';

/**
 * 查找与筛选框用 search，凹下的胶囊，聚焦时一圈强调色；查询有误时在它后面再加 searchInvalid。填写内容的输入框仍是方框，用下面两种
 * 主视图的输入框和文字按钮、对话框的输入框、下拉和次要按钮用 field，窗口背景上的输入框用 windowField，图标键和单选键用 icon，筛选标签用 tag
 * 键自己没有选中语义、不该因 aria-pressed 叠选中底的（如静音键）用 plain
 * 控件本身不复用阅读面的浓度；状态层只在控件范围内出现，不给工具栏整行铺底
 */
export const useViewControlStyles = makeStyles({
  tag: {
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        ...shorthands.borderColor(tokens.colorNeutralStrokeAlpha),
        backgroundColor: roleVar('bg-selected'),
        color: roleVar('text-primary'),
      },
    },
  },
  field: {
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        backgroundColor: roleVar('bg-view-control'),
        ...CONTROL_STATES,
        ...FIELD_BORDER,
      },
      [DISABLED_CONTROL]: DISABLED_STATES,
      ...SPIN_BUTTON_STATES,
      // 原生选项弹出列表独立于闭合控件，不能透出列表后面的正文
      '& option': {
        backgroundColor: tokens.colorNeutralBackground1,
        color: tokens.colorNeutralForeground1,
      },
    },
  },
  search: {
    borderRadius: tokens.borderRadiusCircular,
    paddingLeft: tokens.spacingHorizontalM,
    // Fluent 的焦点下划线是平的，不跟着胶囊的两端弯；强制颜色模式下的焦点由它的轮廓线标出
    '::after': { display: 'none' },
    '& .fui-Button': { borderRadius: tokens.borderRadiusCircular },
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        ...shorthands.borderWidth(0),
        backgroundColor: roleVar('bg-well'),
        boxShadow: wellEdge(tokens.strokeWidthThin, tokens.colorNeutralStrokeAlpha),
        transitionProperty: 'box-shadow',
        transitionDuration: 'var(--motion-faster)',
        ':hover': { backgroundImage: `linear-gradient(${WELL_HOVER}, ${WELL_HOVER})` },
        ':focus-within': {
          boxShadow: wellEdge(WELL_FOCUS_WIDTH, tokens.colorCompoundBrandStroke),
        },
      },
    },
  },
  searchInvalid: {
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        ':focus-within': { boxShadow: wellEdge(WELL_FOCUS_WIDTH, tokens.colorPaletteRedBorder2) },
      },
    },
  },
  windowField: {
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        backgroundColor: roleVar('bg-window-control'),
        ...FIELD_BORDER,
        ':hover': {
          backgroundImage: `linear-gradient(${roleVar('state-hover')}, ${roleVar('state-hover')})`,
        },
        ':active,:hover:active,:active:focus-visible': {
          backgroundImage: `linear-gradient(${roleVar('state-pressed')}, ${roleVar('state-pressed')})`,
        },
      },
    },
  },
  plain: {
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        backgroundColor: 'transparent',
        ...CONTROL_STATES,
      },
    },
  },
  icon: {
    '@media (forced-colors: none)': {
      [ENABLED_CONTROL]: {
        backgroundColor: 'transparent',
        ...CONTROL_STATES,
        '&[aria-checked="true"], &[aria-pressed="true"]': {
          // 选中底叠在状态底色上，悬停和按下时仍保留选中标记
          backgroundImage: `linear-gradient(${roleVar('bg-selected')}, ${roleVar('bg-selected')})`,
        },
      },
    },
  },
});
