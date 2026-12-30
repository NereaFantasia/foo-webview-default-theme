import type { ApiResponseMap } from 'foo-webview-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '../../../src/update/contract.ts';
import { fetchVerified } from '../../../src/update/releaseFetch.ts';
import { toBase64 } from '../../../src/update/templateFiles.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const URL_ = 'https://example.com/fe.zip';
const BYTES = new Uint8Array(300).map((_, index) => index % 251);
const expected = async () => ({ sha256: await sha256(BYTES), size: 300, limit: 300 });

/** 分几块送达的响应；`error` 为真时送完这几块后断开 */
function body(chunks: readonly Uint8Array<ArrayBuffer>[], error = false) {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        if (error) controller.error(new TypeError('连接中断'));
        else controller.close();
      },
    }),
  );
}
/** 整份请求由宿主替身应答；`fetch` 是流式接口，省略时没有这个成员 */
function setup(fetch?: () => Promise<Response>, request: () => ApiResponseMap['http.get'] = whole) {
  const host = installFakeHost();
  host.answer('http.get', request);
  const { http } = host.fb;
  if (fetch) vi.spyOn(http, 'fetch').mockImplementation(fetch);
  return {
    http: fetch ? http : { request: http.request },
    requests: () => host.callsTo('http.get').length,
  };
}
const whole = (): ApiResponseMap['http.get'] => ({
  success: true,
  status: 200,
  headers: {},
  body: toBase64(BYTES),
  responseType: 'base64',
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('下载附件时报进度', () => {
  it('分块收到时逐次报已收字节，不再整份请求一次', async () => {
    const seen: number[] = [];
    const t = setup(async () => body([BYTES.slice(0, 100), BYTES.slice(100)]));
    const answer = await fetchVerified(t.http, URL_, await expected(), (done) => seen.push(done));
    expect(answer).toEqual({ ok: true, value: BYTES });
    expect(seen).toEqual([100, 300]);
    expect(t.requests()).toBe(0);
  });

  it.each([
    ['中途断开', async () => body([BYTES.slice(0, 100)], true)],
    ['内容比清单短', async () => body([BYTES.slice(0, 100)])],
    ['内容比清单长', async () => body([BYTES.slice(), BYTES.slice()])],
    ['内容不符', async () => body([new Uint8Array(300)])],
    ['状态码不是 200', async () => new Response(null, { status: 503 })],
    ['宿主答失败', () => Promise.reject(new TypeError('不支持'))],
    ['宿主没有流式接口', undefined],
  ])('%s时改用整份请求', async (_, fetch) => {
    const t = setup(fetch);
    const answer = await fetchVerified(t.http, URL_, await expected(), () => {});
    expect(answer).toEqual({ ok: true, value: BYTES });
    expect(t.requests()).toBe(1);
  });

  it('两种方式都失败时，按整份请求的失败说明原因', async () => {
    const t = setup(
      () => Promise.reject(new TypeError('连不上')),
      () => hostFailure('OPERATION_FAILED', 'certificate date invalid'),
    );
    expect(await fetchVerified(t.http, URL_, await expected(), () => {})).toMatchObject({
      ok: false,
      problem: 'clock',
    });
  });
});
