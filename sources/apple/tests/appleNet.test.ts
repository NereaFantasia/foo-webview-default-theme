import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppleFetch, isAppleGsaHost } from '../appleNet.ts';

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

describe('Apple GSA 网络传输', () => {
  it('准确识别 Apple GSA 私有根证书域名，不扩大到其他域名', () => {
    expect(isAppleGsaHost('gsa.apple.com')).toBe(true);
    expect(isAppleGsaHost('gsas.apple.com')).toBe(true);
    expect(isAppleGsaHost('gsd.apple.com')).toBe(true);
    expect(isAppleGsaHost('p01.gsa.apple.com')).toBe(true);
    expect(isAppleGsaHost('p01.gsd.apple.com.')).toBe(true);
    expect(isAppleGsaHost('amp-api.music.apple.com')).toBe(false);
    expect(isAppleGsaHost('gsa.apple.com.evil.test')).toBe(false);
  });

  it('非 GSA 域名交给基础 fetch；GSA 域名经 HTTPS_PROXY 发起 CONNECT 并附带代理鉴权头', async () => {
    const connects: { url: string | undefined; auth: string | undefined }[] = [];
    const proxy = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    proxy.on('connect', (req, socket) => {
      connects.push({ url: req.url, auth: req.headers['proxy-authorization'] });
      socket.write('HTTP/1.1 502 GsaTunnelTested\r\n\r\n');
      socket.end();
    });
    servers.push(proxy);
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const { port } = proxy.address() as AddressInfo;

    const base = vi.fn<typeof fetch>(async () => new Response('regular'));
    const appleFetch = createAppleFetch(base, {
      HTTPS_PROXY: `http://u:p@127.0.0.1:${port}`,
    });

    const regular = await appleFetch('https://amp-api.music.apple.com/v1/storefronts/cn');
    expect(await regular.text()).toBe('regular');
    expect(base).toHaveBeenCalledTimes(1);
    expect(connects).toEqual([]);

    await expect(appleFetch('https://gsa.apple.com/grandslam/GsService2/lookup')).rejects.toThrow(
      /502/,
    );
    expect(connects).toEqual([
      {
        url: 'gsa.apple.com:443',
        auth: `Basic ${Buffer.from('u:p').toString('base64')}`,
      },
    ]);
  });
});
