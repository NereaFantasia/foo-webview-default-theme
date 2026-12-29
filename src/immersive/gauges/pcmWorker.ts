import { createMeasure, type MeasureJob, type MeasurePart, type PcmMeasure } from './pcmMeasure.ts';

/** 第一条消息给出要算什么，随后每段一条，整首发完后以 `finish` 结束 */
export type MeasureRequest =
  | { readonly job: MeasureJob }
  | { readonly sampleRate: number; readonly planes: readonly Float32Array[] }
  | { readonly finish: true };

/** 除第一条外，每条请求各有一条应答 */
export interface MeasureReply {
  /** 为 false 时整首作废 */
  readonly ok: boolean;
  readonly part: MeasurePart | null;
}

let measure: PcmMeasure | undefined;

function answer(request: Exclude<MeasureRequest, { job: MeasureJob }>): MeasureReply {
  if (!measure) return { ok: false, part: null };
  if ('finish' in request) return { ok: true, part: measure.finish() };
  const { planes, sampleRate } = request;
  const ok = measure.push(planes, sampleRate, 0, planes[0]?.length ?? 0);
  return { ok, part: ok ? measure.take() : null };
}

addEventListener('message', ({ data }: MessageEvent<MeasureRequest>) => {
  if ('job' in data) {
    measure = createMeasure(data.job);
    return;
  }
  postMessage(answer(data));
});
