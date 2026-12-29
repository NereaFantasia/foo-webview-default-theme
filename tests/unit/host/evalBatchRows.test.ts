import { expect, it } from 'vitest';
import { evalBatchRows } from '../../../src/host/evalBatchRows.ts';
import { hostFailure, listParam } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

/** 宿主替身：这批路径里有 `denied` 就整批拒收，否则每条答它自己的路径 */
function hostDenying(denied: string) {
  const host = installFakeHost();
  host.answer('titleformat.evalBatch', (params) => {
    const paths = listParam(params, 'paths').map(String);
    if (paths.includes(denied)) return hostFailure('PERMISSION_DENIED');
    return {
      success: true,
      pattern: '%title%',
      total: paths.length,
      successCount: paths.length,
      errorCount: 0,
      results: paths.map((path) => ({ path, success: true, result: path })),
    };
  });
  return host;
}

it('一条路径被拒时只有它读不到，其余照常，位置与请求一一对应', async () => {
  const host = hostDenying('c');
  const rows = await evalBatchRows(host.fb, '%title%', ['a', 'b', 'c', 'd', 'e']);
  expect(rows?.map((row) => row?.result ?? null)).toEqual(['a', 'b', null, 'd', 'e']);
});

it('别的失败与调用方失效都答 null', async () => {
  const host = installFakeHost();
  host.answer('titleformat.evalBatch', hostFailure('OPERATION_FAILED'));
  expect(await evalBatchRows(host.fb, '%title%', ['a'])).toBeNull();
  expect(await evalBatchRows(hostDenying('x').fb, '%title%', ['a'], () => false)).toBeNull();
});
