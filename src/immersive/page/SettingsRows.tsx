import { Option, Slider, Switch, makeStyles, mergeClasses } from '@fluentui/react-components';
import { ChevronRight16Regular, type FluentIcon } from '@fluentui/react-icons';
import { useStore } from 'jotai/react';
import { useId, type ReactNode } from 'react';
import { ScrollDropdown } from '../../kit/ScrollDropdown.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useToolsStyles } from '../lyrics-column/toolsStyles.ts';
import { openEditPage } from './editSession.ts';
import styles from './SettingsRows.module.css';

/**
 * 编辑面板里的一段：几行连成一块，段与段之间留一格，可带小标题
 *
 * `own` 表示这一段只属于当前布局，用淡强调色的底；其余是各布局共用的，用中性底
 */
export function SettingsSegment({
  title,
  own = false,
  children,
}: {
  readonly title?: string;
  readonly own?: boolean;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <>
      {title && (
        <h3 id={id} className={styles.title}>
          {title}
        </h3>
      )}
      <div
        className={styles.segment}
        role="group"
        aria-labelledby={title ? id : undefined}
        data-own={own || undefined}
      >
        {children}
      </div>
    </>
  );
}

interface RowProps {
  readonly label: string;
  /** 首层的行都带图标，内页的不带 */
  readonly icon?: FluentIcon;
}

/** 进入内页的一行：标签在左，右边是这一页此刻的值与箭头 */
export function LinkRow({
  label,
  icon: Icon,
  value,
  page,
}: RowProps & { readonly value?: string; readonly page: string }) {
  const store = useStore();
  return (
    <button
      type="button"
      className={mergeClasses(styles.row, styles.link)}
      data-edit-page={page}
      onClick={() => openEditPage(store, page)}
    >
      {Icon && <Icon className={styles.icon} />}
      <span className={styles.label}>{label}</span>
      {value && <span className={styles.value}>{value}</span>}
      <ChevronRight16Regular className={styles.chevron} />
    </button>
  );
}

/** 控件由使用方给的一行：标签在左，控件在右 */
export function FieldRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: (labelId: string) => ReactNode;
}) {
  const labelId = useId();
  return (
    <div className={styles.row} data-setting-row>
      <span id={labelId} className={styles.label}>
        {label}
      </span>
      {children(labelId)}
    </div>
  );
}

/** 开关行：标签在左，开关在右；`marker` 写成 `data-setting`，给要定位这一行的人用 */
export function SwitchRow({
  label,
  icon: Icon,
  checked,
  marker,
  onChange,
}: RowProps & {
  readonly checked: boolean;
  readonly marker?: string;
  onChange(checked: boolean): void;
}) {
  const labelId = useId();
  return (
    <div className={styles.row} data-setting-row>
      {Icon && <Icon className={styles.icon} />}
      <span id={labelId} className={styles.label}>
        {label}
      </span>
      <Switch
        className={styles.switch}
        aria-labelledby={labelId}
        checked={checked}
        data-setting={marker}
        onChange={(_, data) => onChange(data.checked)}
      />
    </div>
  );
}

// Fluent 的下拉框缺省最窄 250，面板里的行只有 336 宽，要给左侧标签留出宽度
const useSelectStyles = makeStyles({ root: { flex: 'none', minWidth: '112px' } });

/** 下拉行：标签在左，下拉在右。选回当前这一项不报 */
export function SelectRow({
  label,
  icon: Icon,
  value,
  options,
  marker,
  onChange,
}: RowProps & {
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly marker?: string;
  onChange(value: string): void;
}) {
  const controls = useViewControlStyles();
  const classes = useSelectStyles();
  const labelId = useId();
  return (
    <div className={styles.row} data-setting-row>
      {Icon && <Icon className={styles.icon} />}
      <span id={labelId} className={styles.label}>
        {label}
      </span>
      <ScrollDropdown
        className={mergeClasses(classes.root, controls.field)}
        size="small"
        value={options.find((option) => option.value === value)?.label ?? ''}
        selectedOptions={[value]}
        aria-labelledby={labelId}
        data-setting={marker}
        onOptionSelect={(_, data) => {
          if (data.optionValue !== undefined && data.optionValue !== value) {
            onChange(data.optionValue);
          }
        }}
      >
        {options.map((option) => (
          <Option key={option.value} value={option.value}>
            {option.label}
          </Option>
        ))}
      </ScrollDropdown>
    </div>
  );
}

/**
 * 滑块行：标签、滑块、读数三段；双击滑块回到缺省，由 `onReset` 做
 *
 * `option` 写成 `data-option`，标出这一行对应的可调项。画面上有对应的线时给 `lit` 与 `onPoint`：
 * 指到线时这一行亮起，指到这一行时线亮起
 */
export function SliderRow({
  label,
  value,
  min,
  max,
  step,
  unit,
  text,
  option,
  lit = false,
  onPoint,
  onChange,
  onReset,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit?: string;
  /** 读数不是「值加单位」时给整段文字，如「2.0 秒」 */
  readonly text?: string;
  readonly option?: string;
  readonly lit?: boolean;
  onPoint?(pointed: boolean): void;
  onChange(value: number): void;
  onReset?(): void;
}) {
  const tools = useToolsStyles();
  const labelId = useId();
  return (
    <div
      className={mergeClasses(styles.row, styles.sliderRow)}
      data-setting-row
      data-lit={lit || undefined}
      onPointerEnter={() => onPoint?.(true)}
      onPointerLeave={() => onPoint?.(false)}
    >
      <span id={labelId} className={styles.label}>
        {label}
      </span>
      <Slider
        className={mergeClasses(styles.slider, tools.slider)}
        size="small"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-labelledby={labelId}
        data-option={option}
        onChange={(_, data) => onChange(data.value)}
        onDoubleClick={onReset}
      />
      <span className={styles.value}>{text ?? `${value}${unit ?? ''}`}</span>
    </div>
  );
}
