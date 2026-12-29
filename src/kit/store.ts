import type { createStore } from 'jotai/vanilla';

/** Jotai 的 store。各服务写入状态，组件经 `Provider` 读取，两者应使用同一个实例 */
export type Store = ReturnType<typeof createStore>;
