import { ToggleButton, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import type { ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useControlSlots } from './sceneContext.ts';

export interface TrayKey<T extends string> {
  readonly value: T;
  /** 悬停提示与读屏名称 */
  readonly label: string;
  readonly regular: ReactElement;
  /** 键亮着时换上的实心图标 */
  readonly filled: ReactElement;
}

export interface KeyTrayProps<T extends string> {
  /** 整组的读屏名称 */
  readonly label: string;
  readonly keys: readonly TrayKey<T>[];
  /** 亮着的键；都不亮时为 null */
  readonly lit: T | null;
  readonly onPress: (value: T) => void;
  /** 每颗键挂的标识属性名，属性值是键的 `value` */
  readonly mark: `data-${string}`;
  /** 托盘的 `data-scene-element` */
  readonly element: string;
}

/**
 * 控制层右上角设置键左边的一组页面键，外观同主窗导航行右端的那一组。
 * 挂载点提供了但还没就位时先不画，没有提供时画在原地
 */
export function KeyTray<T extends string>({
  label,
  keys,
  lit,
  onPress,
  mark,
  element,
}: KeyTrayProps<T>) {
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  const slots = useControlSlots();
  const tray = (
    <NavKeyTray role="group" aria-label={label} data-scene-element={element}>
      {keys.map((key) => {
        const on = key.value === lit;
        return (
          <Tooltip key={key.value} content={key.label} relationship="label">
            <ToggleButton
              appearance="subtle"
              shape="circular"
              className={mergeClasses(controls.icon, classes.key)}
              icon={on ? key.filled : key.regular}
              checked={on}
              onClick={() => onPress(key.value)}
              {...{ [mark]: key.value }}
            />
          </Tooltip>
        );
      })}
    </NavKeyTray>
  );
  if (!slots) return tray;
  return slots.corner ? createPortal(tray, slots.corner) : null;
}
