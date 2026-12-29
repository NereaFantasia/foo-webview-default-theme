import { describe, expect, it, vi } from 'vitest';
import { fetchImage } from '../../../src/host/fetchImage.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const QQ = 'https://y.gtimg.cn/music/photo_new/T002R300x300M000a.jpg';
const refused = new TypeError('Failed to fetch');

/** `direct` 是直接读取的应答，没有时按跨域被拒失败；`status` 为 null 表示宿主也请求失败 */
function setup({ direct, status = 200 }: { direct?: Response; status?: number | null }) {
  vi.stubGlobal('fetch', async () => {
    if (direct) return direct;
    throw refused;
  });
  const host = installFakeHost();
  host.answer(
    'http.get',
    status === null
      ? hostFailure('OPERATION_FAILED', 'Send failed')
      : { success: true, status, body: btoa('image'), responseType: 'base64' },
  );
  return host;
}

describe('取回图片', () => {
  it('图床答跨域许可时直接用，不经宿主', async () => {
    const host = setup({ direct: new Response('direct') });
    expect(await (await fetchImage(QQ)).text()).toBe('direct');
    expect(host.callsTo('http.get')).toEqual([]);
  });

  it('图床不答跨域许可时改由宿主取', async () => {
    const host = setup({});
    const response = await fetchImage(QQ);
    expect(response.ok).toBe(true);
    expect(await response.text()).toBe('image');
    expect(host.callsTo('http.get')).toHaveLength(1);
  });

  it.each([null, 404])('宿主也取不到时抛出直接读取的错误 %#', async (status) => {
    setup({ status });
    await expect(fetchImage(QQ)).rejects.toBe(refused);
  });

  it('本机地址与已取消的请求不经宿主', async () => {
    const host = setup({});
    await expect(fetchImage('http://127.0.0.1:1/cover')).rejects.toBe(refused);
    await expect(fetchImage(QQ, AbortSignal.abort())).rejects.toBe(refused);
    expect(host.callsTo('http.get')).toEqual([]);
  });
});
