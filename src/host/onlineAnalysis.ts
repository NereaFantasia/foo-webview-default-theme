import { sourceKeepsAudioSegments, trackAbilities, trackOrigin } from './trackOrigin.ts';

/**
 * 在线曲目的整轨分析（整轨波形、波形分频与 BPM、DR）怎么取：
 * - `hold`：通知后端预取整首，几项分析共用一份数据，大文件使用临时文件
 * - `segments`：分析不主动预取，宿主按段读取，播放已经预取的部分仍可复用
 * - `off`：不做
 *
 * 只管在线曲目：本地文件照常读，电台流没有整轨，不论选哪档都不做
 */
export const ONLINE_ANALYSIS_CHOICES = ['hold', 'segments', 'off'] as const;
export type OnlineAnalysis = (typeof ONLINE_ANALYSIS_CHOICES)[number];
export const DEFAULT_ONLINE_ANALYSIS: OnlineAnalysis = 'hold';

/** 这一首的整轨分析怎么取：`skip` 不取，`read` 照原地址读，`hold` 先通知后端留这首再读 */
export type AnalysisPlan = 'skip' | 'read' | 'hold';

/** 整轨波形与两种 PCM 来源共用：按曲目来源与用户的选择定这一首怎么取 */
export function analysisPlan(path: string, online: OnlineAnalysis): AnalysisPlan {
  if (!trackAbilities(path).decodesAudio) return 'skip';
  if (trackOrigin(path) !== 'online') return 'read';
  if (online === 'off') return 'skip';
  return online === 'segments' || sourceKeepsAudioSegments(path) ? 'read' : 'hold';
}
