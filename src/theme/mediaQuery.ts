import type { PrimitiveAtom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';

/** 跟随媒体查询所需的成员，与浏览器的 `MediaQueryList` 兼容 */
export interface MediaQuerySource {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

export type MatchMedia = (query: string) => MediaQuerySource;

/** 浏览器的 `matchMedia`。没有该全局函数的环境（如 Node.js）为 null */
export function browserMatchMedia(): MatchMedia | null {
  return typeof matchMedia === 'function' ? (query) => matchMedia(query) : null;
}

/**
 * 将媒体查询的结果写入原子，立即写入一次，之后随系统设置更新。返回停止跟随的函数
 * `source` 为 null 时原子保持原值，返回的函数不执行任何操作
 */
export function syncMediaQuery(
  store: Store,
  target: PrimitiveAtom<boolean>,
  query: string,
  source: MatchMedia | null,
): () => void {
  if (!source) return () => {};
  const media = source(query);
  const update = () => store.set(target, media.matches);
  update();
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}
