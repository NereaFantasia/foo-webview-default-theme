import { arrange, blend } from './autoMix.ts';

/** 每项工作的参数与结果就是 `autoMix.ts` 里同名函数的 */
export type MixJob =
  | { readonly kind: 'arrange'; readonly args: Parameters<typeof arrange> }
  | { readonly kind: 'blend'; readonly args: Parameters<typeof blend> };

addEventListener('message', ({ data }: MessageEvent<MixJob>) => {
  if (data.kind === 'arrange') {
    postMessage(arrange(...data.args));
    return;
  }
  const mixed = blend(...data.args);
  postMessage(mixed, { transfer: mixed?.channels.map(({ buffer }) => buffer) ?? [] });
});
