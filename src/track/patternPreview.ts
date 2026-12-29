import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';

/**
 * 对话框里的示例：`values` 与传入的路径一一对应，求值失败或读不到信息的是空串。invalid 是宿主无法编译这个串；
 * failed 是宿主没有答复，或调用方要的数据还没到
 */
export type PatternPreview =
  | { readonly status: 'ready'; readonly values: readonly string[] }
  | { readonly status: 'invalid' | 'failed' };

/** 用 `pattern` 对这些路径各求一次值；空路径数组只校验能否编译。路径要带 subsong 后缀（`trackPathOf`） */
export async function evalPatternPreview(
  host: { readonly titleformat: Pick<typeof fb.titleformat, 'evalBatch'> },
  pattern: string,
  paths: readonly string[],
): Promise<PatternPreview> {
  const answer = await settle(() => host.titleformat.evalBatch(pattern, [...paths]));
  if (answer?.success !== true)
    return { status: answer?.code === 'INVALID_PARAMS' ? 'invalid' : 'failed' };
  return {
    status: 'ready',
    values: paths.map((_, at) => {
      const row = answer.results[at];
      return row?.success && row.infoAvailable !== false ? (row.result ?? '') : '';
    }),
  };
}
