import { useEventCallback } from '@fluentui/react-components';
import { useState } from 'react';

/**
 * 受控悬停提示的显隐，带一个外部压制条件（浮层开着、预览开着时不出提示）
 *
 * 压制期间 Fluent 记的是「已隐藏」，指针离开时不再报告，自己记的显隐会停在「显示」；压制一解除，停住的
 * 提示就会冒出来，几个键同时解除时还会叠着显示。所以压制期间不认「显示」，压制一开始就清掉已记下的显示。
 * Fluent 沿用指针移入那一刻的回调，延迟过后才报告，所以回调要读报告那一刻的压制条件
 * 返回值的两项分别交给 Tooltip 的 `visible` 与 `onVisibleChange`
 */
export function useSuppressibleTip(suppressed: boolean): {
  readonly visible: boolean;
  readonly onVisibleChange: (event: unknown, data: { readonly visible: boolean }) => void;
} {
  const [tip, setTip] = useState(false);
  if (suppressed && tip) setTip(false);
  const onVisibleChange = useEventCallback((_: unknown, data: { readonly visible: boolean }) =>
    setTip(data.visible && !suppressed),
  );
  return { visible: tip && !suppressed, onVisibleChange };
}
