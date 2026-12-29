import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from './hostCall.ts';

type EvalBatchFace = Pick<typeof fb.titleformat, 'evalBatch'>;
type EvalRow = Extract<
  Awaited<ReturnType<EvalBatchFace['evalBatch']>>,
  { success: true }
>['results'][number];

/** 一次调用里，拆批定位被拒路径最多增加的请求数 */
const MAX_RECOVERY_CALLS = 128;

/**
 * 对一批路径求值，答各路径的结果行，位置与 `paths` 一一对应。宿主先校验整批路径，一条被拒时整批答
 * `PERMISSION_DENIED`：这时对半拆开重问，被拒的那几条位置上是 null，其余照常求值。
 * 别的失败、没有应答，或 `alive` 变假时答 null
 */
export async function evalBatchRows(
  host: { readonly titleformat: EvalBatchFace },
  pattern: string,
  paths: readonly string[],
  alive: () => boolean = () => true,
): Promise<(EvalRow | null)[] | null> {
  let budget = MAX_RECOVERY_CALLS;
  async function read(batch: readonly string[]): Promise<(EvalRow | null)[] | null> {
    const answer = await settle(() => host.titleformat.evalBatch(pattern, [...batch]));
    if (!alive() || !answer) return null;
    if (answer.success === true) return batch.map((_, at) => answer.results[at] ?? null);
    if (answer.code !== 'PERMISSION_DENIED') return null;
    if (batch.length <= 1 || budget < 2) return batch.map(() => null);
    budget -= 2;
    const middle = Math.floor(batch.length / 2);
    const head = await read(batch.slice(0, middle));
    const tail = head && (await read(batch.slice(middle)));
    return head && tail ? [...head, ...tail] : null;
  }
  return read(paths);
}
