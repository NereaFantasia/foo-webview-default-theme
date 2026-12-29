import { createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { createTrackArtwork } from '../../../src/covers/trackArtwork.ts';
import { startOnlineTracks } from '../../../src/playback/onlineTracks.ts';
import { musicTrack } from '../../fixtures/music.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const ONLINE = 'http://127.0.0.1:51234/music/stream/wy/64317.flac?q=flac';
const COVER = 'https://p1.music.126.net/a/109951.jpg';

function setup() {
  const host = installFakeHost();
  host.answer('artwork.getFb2kUrlByPath', (params) => ({
    success: true,
    available: true,
    type: 'front',
    path: String(params['path']),
    dataUrl: `fb2k://artwork/?path=${String(params['path'])}`,
  }));
  const store = createStore();
  const online = startOnlineTracks(store, { tracks: async () => [] });
  const want = vi.fn();
  const artwork = createTrackArtwork(store, { want }, host.fb);
  return { host, online, want, artwork };
}

describe('取曲目封面', () => {
  it('本地曲目原样问宿主', async () => {
    const { host, artwork } = setup();
    const answer = await artwork.urlOf('file://E:/a.flac', 'front', { maxSize: 96 });
    expect(answer).toMatchObject({ success: true, available: true });
    expect(host.callsTo('artwork.getFb2kUrlByPath')).toHaveLength(1);
  });

  it('在线曲目不问宿主，答按设备像素取档的上游封面；只有正面', async () => {
    const { host, online, artwork } = setup();
    online.remember([musicTrack('64317', { artwork: COVER })]);
    expect(await artwork.urlOf(ONLINE, 'front', { maxSize: 96 })).toMatchObject({
      success: true,
      available: true,
      dataUrl: `${COVER}?param=128y128`,
    });
    expect(await artwork.urlOf(ONLINE, 'front', { maxSize: 300 })).toMatchObject({
      dataUrl: `${COVER}?param=512y512`,
    });
    expect(await artwork.urlOf(ONLINE, 'back')).toMatchObject({ available: false, dataUrl: '' });
    expect(host.callsTo('artwork.getFb2kUrlByPath')).toEqual([]);
  });

  it('B 站封面在路径后按高取档；地址里已带尺寸时原样用', async () => {
    const { online, artwork } = setup();
    const art = 'https://i1.hdslb.com/bfs/archive/6190f209.jpg';
    online.remember([
      musicTrack('BV1_1', { ref: { platform: 'bl', id: 'BV1_1' }, artwork: art }),
      musicTrack('BV2_1', { ref: { platform: 'bl', id: 'BV2_1' }, artwork: `${art}@1e_1c.webp` }),
    ]);
    const address = (id: string) => `http://127.0.0.1:51234/music/stream/bl/${id}.m4a?q=128k`;
    expect(await artwork.urlOf(address('BV1_1'), 'front', { maxSize: 200 })).toMatchObject({
      dataUrl: `${art}@256h.webp`,
    });
    expect(await artwork.urlOf(address('BV2_1'), 'front', { maxSize: 200 })).toMatchObject({
      dataUrl: `${art}@1e_1c.webp`,
    });
  });

  it('QQ 封面取图床有的、不小于要的边长的最小一档，最大 800；酷狗把路径里的边长按档换掉，最大 1000', async () => {
    const { online, artwork } = setup();
    const qq = (edge: number) =>
      `https://y.gtimg.cn/music/photo_new/T002R${edge}x${edge}M000000aiR9x2ok24A_2.jpg`;
    const kugou = (edge: number) =>
      `https://imge.kugou.com/stdmusic/${edge}/20230920/20230920142503632013.jpg`;
    online.remember([
      musicTrack('q1', { ref: { platform: 'tx', id: 'q1' }, artwork: qq(800) }),
      musicTrack('k1', { ref: { platform: 'kg', id: 'k1' }, artwork: kugou(1000) }),
    ]);
    const cover = async (platform: string, id: string, maxSize?: number) => {
      const answer = await artwork.urlOf(
        `http://127.0.0.1:51234/music/stream/${platform}/${id}.mp3?q=320k`,
        'front',
        maxSize === undefined ? undefined : { maxSize },
      );
      return answer.success ? answer.dataUrl : null;
    };
    expect(await cover('tx', 'q1', 200)).toBe(qq(300));
    expect(await cover('tx', 'q1', 300)).toBe(qq(300));
    expect(await cover('tx', 'q1', 2000)).toBe(qq(800));
    expect(await cover('kg', 'k1', 200)).toBe(kugou(256));
    expect(await cover('kg', 'k1', 2000)).toBe(kugou(1000));
    // 不给尺寸时用来源包给的地址
    expect(await cover('tx', 'q1')).toBe(qq(800));
  });

  it('展示信息还没到时先要再等；后端答没有这一首时答不可用', async () => {
    const { online, want, artwork } = setup();
    const pending = artwork.urlOf(ONLINE);
    expect(want).toHaveBeenCalledWith([{ platform: 'wy', id: '64317' }]);
    online.remember([musicTrack('64317', { artwork: COVER })]);
    expect(await pending).toMatchObject({ available: true, dataUrl: COVER });
    const gone = 'http://127.0.0.1:51234/music/stream/wy/1.flac?q=flac';
    const missing = artwork.urlOf(gone);
    online.remember([musicTrack('1', { artwork: null })]);
    expect(await missing).toMatchObject({ available: false });
  });

  it('等不到展示信息时到上限就答不可用', async () => {
    vi.useFakeTimers();
    const { artwork } = setup();
    const pending = artwork.urlOf(ONLINE);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await pending).toMatchObject({ available: false });
    vi.useRealTimers();
  });
});
