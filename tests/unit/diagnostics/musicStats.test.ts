import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { musicStatsText, resetMusicStats } from '../../../src/diagnostics/musicStats.ts';
import { startMusicClient } from '../../../src/playback/musicClient.ts';
import {
  BackendRequestError,
  type BackendConnection,
} from '../../../src/server/backendConnection.ts';

beforeEach(resetMusicStats);

function setup() {
  const request = vi.fn<BackendConnection['request']>();
  const client = startMusicClient({ request });
  onTestFinished(() => client.dispose());
  return { request, client };
}

const refused = (code: string) =>
  new BackendRequestError(400, { protocol: 1, success: false, error: { code, message: 'x' } });

describe('在线音乐请求的失败计数', () => {
  it('没失败过时没有这一行', () => {
    expect(musicStatsText()).toBeNull();
  });

  it('按路由、平台与错误码分开计；不针对平台的请求写 -', async () => {
    const { request, client } = setup();
    request.mockRejectedValueOnce(refused('rate-limited'));
    request.mockRejectedValueOnce(refused('rate-limited'));
    request.mockRejectedValueOnce(refused('track-missing'));
    request.mockRejectedValueOnce(new BackendRequestError(403, null));
    const query = { platform: 'wy', kind: 'track', query: 'a', cursor: null } as const;
    await expect(client.search(query)).rejects.toThrow();
    await expect(client.search(query)).rejects.toThrow();
    await expect(
      client.resolve({ ref: { platform: 'kg', id: '1' }, quality: 'flac' }),
    ).rejects.toThrow();
    await expect(client.status()).rejects.toThrow();
    expect(musicStatsText()).toBe(
      'request failures: search:wy:rate-limited=2 resolve:kg:track-missing=1 ' +
        'status:-:backend-unavailable=1',
    );
  });

  it('页面自己撤销的请求不计', async () => {
    const { client } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(client.status({ signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(musicStatsText()).toBeNull();
  });
});
