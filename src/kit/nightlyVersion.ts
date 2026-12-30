/** 每日构建的第三段是日期加两位序号，如 `0.5.2026123001`；正式版的第三段到不了这个数 */
const FIRST_NIGHTLY = 2020010100;

export function isNightlyVersion(version: string): boolean {
  const match = /^\d+\.\d+\.(\d+)$/.exec(version);
  return match !== null && Number(match[1]) >= FIRST_NIGHTLY;
}
