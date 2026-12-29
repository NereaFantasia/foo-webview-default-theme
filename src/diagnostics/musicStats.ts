/**
 * 本次运行里页面向后端发的在线音乐请求失败了几次，按路由、平台与错误码分开计。播放时打开地址的失败另由
 * 后端记录；这里补上搜索、取地址这类请求的失败，问题报告里才看得出哪个平台、哪一步出错最多
 */
const counts = new Map<string, number>();

/** `route` 是去掉 `/music/` 的路由名，`platform` 在请求不针对某个平台时为 null */
export function countMusicFailure(route: string, platform: string | null, code: string): void {
  const key = `${route}:${platform ?? '-'}:${code}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** 在线音乐服务卡复制文本里的一行；没失败过时为 null */
export function musicStatsText(): string | null {
  if (counts.size === 0) return null;
  const parts = [...counts].map(([key, count]) => `${key}=${String(count)}`);
  return `request failures: ${parts.join(' ')}`;
}

export function resetMusicStats(): void {
  counts.clear();
}
