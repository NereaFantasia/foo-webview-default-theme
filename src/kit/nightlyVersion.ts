/** 主题与在线音乐模块的每日构建，第三段是日期加两位序号，如 `0.5.2026123001`；正式版的第三段到不了这个数 */
const FIRST_NIGHTLY = 2020010100;

export function isNightlyVersion(version: string): boolean {
  const match = /^\d+\.\d+\.(\d+)$/.exec(version);
  return match !== null && Number(match[1]) >= FIRST_NIGHTLY;
}

/**
 * 组件的每日构建，如 `2.5.0-nightly.2026123101`：低于正式的 2.5.0，正式版发布后照常升级。
 * 主题用不了这种写法，引导页只认三段数字
 */
export function isNightlyPlugin(version: string): boolean {
  return /^\d+\.\d+\.\d+-nightly\.\d{10}$/.test(version);
}
