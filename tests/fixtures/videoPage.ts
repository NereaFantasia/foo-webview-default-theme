import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openPlayer } from './playerPage.ts';
import { makeTrack } from './tracks.ts';

/** 把夹具里的媒体当作 video-sample.webm 这个地址回出去，认单段 Range；后注册的路由优先 */
export async function routeVideoSample(page: Page, name: string, contentType: string) {
  const media = await readFile(new URL(`./${name}`, import.meta.url));
  await page.route('**/video-sample.webm', (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers()['range'] ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), media.length - 1) : media.length - 1;
    return route.fulfill({
      status: range ? 206 : 200,
      contentType,
      headers: {
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${media.length}` } : {}),
      },
      body: media.subarray(start, end + 1),
    });
  });
  return media.length;
}

interface Chapter {
  readonly start: number;
  readonly end: number;
  readonly subsong?: number;
  readonly title?: string;
}

export async function openVideo(
  page: Page,
  width = 1280,
  subsong = 0,
  chapters?: readonly Chapter[],
) {
  const size = await routeVideoSample(page, 'video.webm', 'video/webm');
  const fixture = await openPlayer(page, {
    width,
    state: {
      state: 'paused',
      position: 5,
      track: null,
    },
  });
  fixture.state.track = makeTrack({
    title: 'Video sample',
    path: 'E:\\video.webm',
    handle: subsong === 0 ? 'E:\\video.webm' : `E:\\video.webm|subsong:${subsong}`,
    subsong,
    duration: 60,
  });
  fixture.host.answer('media.getContainerInfo', {
    success: true,
    recognized: true,
    container: 'webm',
    tracks: [{ id: '1', type: 'video', codec: 'V_VP8', width: 320, height: 180 }],
    attachments: [],
    ...(chapters ? { chapters: [...chapters] } : {}),
  });
  fixture.host.answer('media.getStreamUrl', {
    success: true,
    url: new URL('/video-sample.webm', page.url()).href,
    mimeType: 'video/webm',
    size,
  });
  fixture.host.answer('playback.getPosition', () => ({
    success: true,
    position: fixture.state.position,
    duration: 60,
    path: 'E:\\video.webm',
    subsong,
    hostTime: Date.now(),
  }));
  fixture.host.answer('window.isFullscreen', {
    success: true,
    isFullscreen: false,
    fullscreen: false,
    windowId: 'main',
  });
  fixture.host.answer('window.enterFullscreen', { success: true, isFullscreen: true });
  fixture.host.answer('window.exitFullscreen', { success: true, isFullscreen: false });
  await page.reload();
  await expect(page.locator('[data-video-entry]')).toBeVisible();
  await page.locator('[data-video-entry]').click();
  await expect(page.getByRole('region', { name: '视频', exact: true })).toBeVisible();
  return fixture;
}

/** 用仓库里的无声 H.264 文件跑完整视频页，只有本机后端的答复与宿主由夹具提供 */
export async function openAppleVideo(page: Page) {
  const fixture = await openPlayer(page, { state: { state: 'paused', position: 1, track: null } });
  const pageUrl = new URL(page.url());
  const port = pageUrl.port === '57777' ? 57778 : 57777;
  const origin = `http://127.0.0.1:${port}`;
  const headers = { 'Access-Control-Allow-Origin': pageUrl.origin };
  const id = '00000000-0000-0000-0000-000000000001';
  const ref = { platform: 'am', id: 'mv_1001' };
  const path = `${origin}/music/stream/am/${ref.id}.m4a?q=320k`;
  const stream = `/music/video/am/${ref.id}.mp4?k=${'a'.repeat(32)}`;
  const media = await readFile(new URL('./motionClip.mp4', import.meta.url));
  const tiers = [1080, 720, 480].map((height) => ({
    id: height,
    name: `${height}P`,
    locked: null,
  }));
  // motionClip.mp4 只有一个同步帧。解码参数来自样本描述的 avcC
  const index = {
    codec: 'avc1.64000b',
    description: 'AWQAC//hABtnZAALrHIEQgv5cBEAAAMAAQAAAwAUDxQphGABAAdo6EOGSyLA/fj4AA==',
    size: media.length,
    frames: [{ time: 0, offset: 1302, size: 2083 }],
  };
  fixture.state.track = makeTrack({ path, handle: path, title: 'MV 片段', duration: 4 });
  await page.route(`${origin}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const send = (json: unknown) => route.fulfill({ headers, json });
    const answer = (data: unknown) => send({ protocol: 1, success: true, data });
    if (url.pathname === '/health')
      return send({
        protocol: 1,
        version: '1.0.0',
        pid: 1,
        installId: id,
        sessionId: id,
        launchId: id,
      });
    if (url.pathname === '/history/recent') return send({ entries: [] });
    if (url.pathname === '/history/count') return send({ count: 0 });
    if (url.pathname === '/history/stats') return send({ count: 0, bytes: 0, saved: true });
    if (url.pathname === '/lyrics/limit') return send({ success: true });
    if (!url.pathname.startsWith('/music/')) return route.fulfill({ status: 404, headers });
    if (url.pathname === '/music/tracks')
      return answer([
        {
          ref,
          title: 'MV 片段',
          subtitle: null,
          artists: [],
          album: null,
          durationMs: 4000,
          artwork: null,
          qualities: ['320k'],
          access: null,
          video: { qualities: [480, 720, 1080] },
        },
      ]);
    if (url.pathname === '/music/video-stream' || url.pathname === '/music/video') {
      const input: unknown = request.postDataJSON();
      const tier =
        input && typeof input === 'object' && 'tier' in input && typeof input.tier === 'number'
          ? input.tier
          : null;
      const height = tier ?? 1080;
      return answer({
        stream: stream + (tier ? `&q=${tier}` : ''),
        chapters: [],
        chapterAuthor: null,
        subtitles: [],
        subtitlesNeedLogin: false,
        tiers,
        format: {
          codecs: index.codec,
          width: 128,
          height: 72,
          frameRate: 10,
          bitrate: 28000,
          dynamicRange: 'sdr',
          tier: { id: height, name: `${height}P` },
        },
      });
    }
    if (
      url.pathname !== `/music/video/am/${ref.id}.mp4` ||
      !request.url().startsWith(origin + stream)
    )
      return send({
        protocol: 1,
        success: false,
        error: { code: 'unsupported', message: '未提供此项资料' },
      });
    const tier = url.searchParams.get('q');
    // 该档有地址，但内容无法解码
    if (tier === '480')
      return route.fulfill({ headers, contentType: 'video/mp4', body: Buffer.alloc(32) });
    const header = request.headers()['range'];
    if (url.searchParams.get('preview') === '1') {
      if (tier === '720') return route.fulfill({ status: 204, headers });
      if (!header) return send(index);
      if (header !== 'bytes=1302-3384') return route.fulfill({ status: 416 });
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(header ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(media.length - 1, Number(range[2])) : media.length - 1;
    return route.fulfill({
      status: range ? 206 : 200,
      contentType: 'video/mp4',
      headers: {
        ...headers,
        'Access-Control-Expose-Headers': 'Content-Range',
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${media.length}` } : {}),
      },
      body: media.subarray(start, end + 1),
    });
  });
  await page.goto(`/?manual-backend=${port}:${'a'.repeat(64)}`);
  await page.locator('[data-video-entry]').click();
  await expect(page.getByRole('button', { name: '画质：1080P' })).toBeVisible();
  return fixture;
}
