import { makeStyles, Radio, RadioGroup, tokens } from '@fluentui/react-components';
import { useId, type ReactNode } from 'react';
import styles from './SettingsChoice.module.css';

export interface SettingsChoiceOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** 预览缩略图元素，按 16:10 比例渲染并对屏幕阅读器隐藏 */
  readonly preview: ReactNode;
  readonly disabled?: boolean;
}

export interface SettingsChoiceProps<T extends string> {
  readonly options: readonly SettingsChoiceOption<T>[];
  readonly value: T;
  readonly disabled?: boolean;
  /** 列数上限，缺省 5；放不下时减列 */
  readonly columns?: number;
  /** 缩略图的宽高比，缺省 16 / 10；预览是窗口里的一带时给与那一带一致的比例 */
  readonly aspect?: string;
  /** 缩略图宽度上限，缺省 190；宽高比很扁的预览要放宽，才看得清里面的内容 */
  readonly tileMaxWidth?: number;
  /** 关联的标题无障碍 ID，通常由外层 Field 自动注入 */
  readonly labelId?: string | undefined;
  readonly descriptionId?: string | undefined;
  /** 选项变更回调，选中当前已选项时不触发 */
  onChange(value: T): void;
}

/** 缩略图宽度上限；不足 5 列时按它限制总宽 */
const TILE_MAX_WIDTH = 190;
/** 缩略图宽度下限：再窄，下面的名称就要折成三四行 */
const TILE_MIN_WIDTH = 96;
const MAX_COLUMNS = 5;

// Fluent 单选组容器样式，通过 makeStyles 实现网格布局
const useStyles = makeStyles({
  group: {
    display: 'grid',
    columnGap: tokens.spacingHorizontalM,
    rowGap: tokens.spacingVerticalM,
  },
  // 右边已有列距，不再留内边距：窄列里短名称少折一次行
  label: { paddingRight: 0 },
});

/**
 * 设置卡缩略图单选控件，以网格形式展示带缩略预览的单选项
 *
 * 预览区域作为关联 label 支持点击激活；选中状态由受控属性驱动
 */
export function SettingsChoice<T extends string>({
  options,
  value,
  disabled = false,
  columns,
  aspect,
  tileMaxWidth = TILE_MAX_WIDTH,
  labelId,
  descriptionId,
  onChange,
}: SettingsChoiceProps<T>) {
  const classes = useStyles();
  const idBase = useId();
  const count = Math.max(1, Math.min(columns ?? options.length, MAX_COLUMNS));
  const gaps = `${count - 1} * ${tokens.spacingHorizontalM}`;
  return (
    <RadioGroup
      className={classes.group}
      style={{
        // 列数随宽度减少，最多 `count` 列
        gridTemplateColumns: `repeat(auto-fill, minmax(max(${TILE_MIN_WIDTH}px, (100% - ${gaps}) / ${count}), 1fr))`,
        ...(count < MAX_COLUMNS && {
          maxWidth: `calc(${count} * ${tileMaxWidth}px + ${gaps})`,
        }),
      }}
      aria-labelledby={labelId}
      aria-describedby={descriptionId}
      disabled={disabled}
      value={value}
      onChange={(_, data) => {
        const next = options.find((option) => option.value === data.value);
        if (next && !next.disabled && next.value !== value) onChange(next.value);
      }}
    >
      {options.map((option, index) => {
        const inputId = `${idBase}-${index}`;
        const off = disabled || option.disabled === true;
        return (
          <div
            key={option.value}
            className={styles.tile}
            data-selected={option.value === value || undefined}
            data-disabled={off || undefined}
          >
            <label
              className={styles.thumb}
              style={aspect ? { aspectRatio: aspect } : undefined}
              htmlFor={inputId}
              aria-hidden
            >
              {option.preview}
            </label>
            <Radio
              value={option.value}
              label={{ className: classes.label, children: option.label }}
              disabled={off}
              input={{ id: inputId, 'aria-label': option.label }}
            />
          </div>
        );
      })}
    </RadioGroup>
  );
}
