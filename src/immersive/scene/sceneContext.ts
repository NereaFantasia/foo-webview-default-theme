import { createContext, useContext } from 'react';
import type { SceneActions } from './sceneActions.ts';

/** 场景状态动作上下文；子元素仅通过该接口变更版式状态 */
export const SceneActionsContext = createContext<SceneActions | null>(null);

export function useSceneActions(): SceneActions {
  const actions = useContext(SceneActionsContext);
  if (!actions) throw new Error('场景动作只能在预设场景里用');
  return actions;
}

/**
 * 控制层常驻挂载插槽
 *
 * 为预设场景提供左侧附加功能键插槽；元素通过 Portal 挂载至控制层以保持 DOM 顺序与焦点序列一致，
 * 并共享控制层的交互淡出遮罩；挂载点未就绪时保持空状态以避免原地闪烁。`edit` 铺满整层，放编辑面板。
 * `corner` 在右上角设置键的左边
 */
export interface ControlSlots {
  readonly views: HTMLElement | null;
  readonly edit: HTMLElement | null;
  readonly corner: HTMLElement | null;
}

/** 控制层插槽上下文；缺省时降级为原地渲染 */
export const ControlSlotsContext = createContext<ControlSlots | null>(null);

/**
 * 场景临时接管右上角的退出键：点它执行 `run`，不再离开这一页；`label` 是这时的读屏名称与悬停提示。
 * 按 Esc 键由场景自己登记的命令处理，与退出键的含义保持一致
 */
export interface EscapeClaim {
  readonly label: string;
  readonly run: () => void;
}

/** 交出或收回退出键：传 null 收回，退出键回到离开这一页；不在沉浸视图里时为 null */
export const EscapeClaimContext = createContext<((claim: EscapeClaim | null) => void) | null>(null);

export function useControlSlots(): ControlSlots | null {
  return useContext(ControlSlotsContext);
}

/** 封面列此刻居中、侧栏收着时为真；由预设场景按推导出的版式给，不在预设场景里时为假 */
export const SceneCenteredContext = createContext(false);

/** 场景外框规格与渲染条件；预设布局仅依据此帧规格排版，不直接查询窗口尺寸 */
export interface SceneFrame {
  readonly width: number;
  readonly height: number;
  /** 视图可见性标志；隐藏时挂起逐帧动画与重绘调度 */
  readonly visible: boolean;
  /** 渲染性能降级标志；触发时半透明模糊表面降级为近实底 */
  readonly degraded: boolean;
}

export const SceneFrameContext = createContext<SceneFrame>({
  width: 0,
  height: 0,
  visible: true,
  degraded: false,
});

export function useSceneFrame(): SceneFrame {
  return useContext(SceneFrameContext);
}
