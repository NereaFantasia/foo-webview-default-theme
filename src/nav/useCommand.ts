import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import type { CommandRegistry, CommandSpec } from './commandRegistry.ts';

export const CommandsContext = createContext<Pick<CommandRegistry, 'register' | 'list'> | null>(
  null,
);

/**
 * 在组件挂载期间登记一条命令。`run` 与 `enabled` 始终采用最近一次渲染传入的函数，调用方无需缓存。
 * 只有 id、层、`early`、按键或鼠标键改变时才重新登记。命令只在特定状态下可用时（如浮层打开时处理 Esc），应在 `enabled` 中判断该状态
 */
export function useCommand(spec: CommandSpec): void {
  const commands = useContext(CommandsContext);
  if (!commands) throw new Error('命令注册器尚未提供');
  const latest = useRef(spec);
  useLayoutEffect(() => {
    latest.current = spec;
  });
  const { id, layer, early } = spec;
  // 按键表通常在每次渲染时新建，按内容比较可避免重复登记
  const keys = JSON.stringify(spec.keys ?? []);
  const buttons = JSON.stringify(spec.buttons ?? []);
  useEffect(() => {
    const { keys: chords, buttons: codes } = latest.current;
    return commands.register({
      id,
      layer,
      early,
      keys: chords,
      buttons: codes,
      enabled: (input) => latest.current.enabled?.(input) ?? true,
      run: (input) => latest.current.run(input),
    });
  }, [commands, id, layer, early, keys, buttons]);
}
