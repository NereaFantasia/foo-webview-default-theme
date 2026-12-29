import type { ServerResponse } from 'node:http';
import type { MusicFailureCode } from '../../src/server/musicProtocol.ts';
import { CHECK_FAILURE_HEADER } from '../../src/server/onlineAddress.ts';

/**
 * 应答起播前的核对：`open` 成功答 200，失败答 502 并附失败码。请求中途断开时取消打开
 *
 * 不计入播放器打开失败的记录：页面据那份记录判断哪一首被跳过
 */
export async function answerCheck(
  response: ServerResponse,
  lifetime: AbortSignal,
  open: (signal: AbortSignal) => Promise<unknown>,
  codeOf: (error: unknown) => MusicFailureCode,
): Promise<void> {
  const client = new AbortController();
  response.once('close', () => client.abort());
  const signal = AbortSignal.any([lifetime, client.signal]);
  try {
    await open(signal);
    response.writeHead(200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    if (signal.aborted) return void response.destroy();
    response.writeHead(502, {
      'Cache-Control': 'no-store',
      [CHECK_FAILURE_HEADER]: codeOf(error),
    });
  }
  response.end();
}
