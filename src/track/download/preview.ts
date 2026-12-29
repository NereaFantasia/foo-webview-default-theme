// 命名与自定义字段的示例：抽几首媒体库曲目，按写法求值

import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';

const SAMPLES = 3;

export interface SampleTrack {
  readonly handle: string;
  readonly title: string;
}

export interface PreviewHost {
  readonly library: Pick<typeof fb.library, 'getRandomTracks'>;
  readonly titleformat: Pick<typeof fb.titleformat, 'evalFields'>;
}

/** 随机抽几首用来示例；媒体库是空的或读取失败时为空 */
export async function sampleTracks(host: PreviewHost = fb): Promise<readonly SampleTrack[]> {
  const answer = await settle(() => host.library.getRandomTracks(SAMPLES));
  if (answer?.success !== true) return [];
  return answer.tracks.map(({ handle, title }) => ({ handle, title }));
}

/** 各写法对这一首求出的值，顺序同 `patterns`；求值失败时为 null */
export async function evalPatterns(
  handle: string,
  patterns: readonly string[],
  host: PreviewHost = fb,
): Promise<readonly string[] | null> {
  if (!patterns.length) return [];
  const fields = Object.fromEntries(patterns.map((pattern, at) => [`p${at}`, pattern]));
  const answer = await settle(() => host.titleformat.evalFields(handle, fields));
  if (answer?.success !== true) return null;
  return patterns.map((_, at) => String(answer[`p${at}`] ?? ''));
}
