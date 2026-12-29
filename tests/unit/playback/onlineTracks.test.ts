import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { SILENT_SECONDS } from '../../../src/server/onlineAddress.ts';
import type { MusicClient } from '../../../src/playback/musicClient.ts';
import {
  onlineCoverUrl,
  stationCoverUrl,
  onlineTracksAtom,
  startOnlineTracks,
  withOnlineTrack,
} from '../../../src/playback/onlineTracks.ts';
import type { MusicTrack } from '../../../src/server/musicObjects.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

const INFO: MusicTrack = {
  ref: { platform: 'wy', id: '64317' },
  title: '因为爱情',
  subtitle: null,
  artists: [
    { ref: { platform: 'wy', id: '2116' }, name: '陈奕迅' },
    { ref: { platform: 'wy', id: '9621' }, name: '王菲' },
  ],
  album: { ref: null, title: 'Stranger Under My Skin' },
  durationMs: 218277,
  artwork: null,
  qualities: ['128k', '320k'],
  access: 'vip',
};
const PATH = 'http://127.0.0.1:51234/music/stream/wy/64317.mp3?q=320k';

/** 等替身在微任务里答完、服务把应答写进状态。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(tracks: MusicClient['tracks']) {
  const store = createStore();
  const client = { tracks: vi.fn(tracks) };
  const service = startOnlineTracks(store, client);
  onTestFinished(() => service.dispose());
  return { store, client, service, info: () => store.get(onlineTracksAtom) };
}

describe('在线曲目的展示信息', () => {
  it('盖上曲名、艺人与专辑；时长以宿主读到的为准，没读到时用上游的', () => {
    const tracks = new Map([['wy:64317', INFO]]);
    const tagged = makeTrack({ path: PATH, title: PATH, artist: '', artists: [], duration: 0 });
    expect(withOnlineTrack(tagged, tracks)).toMatchObject({
      title: '因为爱情',
      artist: '陈奕迅, 王菲',
      artists: ['陈奕迅', '王菲'],
      album: 'Stranger Under My Skin',
      duration: 218.277,
      path: PATH,
    });
    expect(withOnlineTrack({ ...tagged, duration: 217.5 }, tracks).duration).toBe(217.5);
    // 打不开时放的是代替它的静音，不当成这首歌的时长
    expect(withOnlineTrack({ ...tagged, duration: SILENT_SECONDS }, tracks).duration).toBe(218.277);
  });

  // 流里的标签可能来自别的版本：留着专辑艺人，书脊、艺人行会印出别的曲目的艺人
  it('清空流里标签的专辑艺人', () => {
    const tagged = makeTrack({ path: PATH, albumArtist: '别人', albumArtists: ['别人'] });
    expect(withOnlineTrack(tagged, new Map([['wy:64317', INFO]]))).toMatchObject({
      albumArtist: '',
      albumArtists: [],
    });
  });

  it('不是在线曲目、还没取到或后端答没有时原样交回', () => {
    const local = makeTrack();
    const tagged = makeTrack({ path: PATH, title: PATH });
    expect(withOnlineTrack(local, new Map([['wy:64317', INFO]]))).toBe(local);
    expect(withOnlineTrack(tagged, new Map())).toBe(tagged);
    expect(withOnlineTrack(tagged, new Map([['wy:64317', null]]))).toBe(tagged);
  });

  it('按平台分批取，每批最多 100 首；取过的与正在取的不重取，没有的记成 null', async () => {
    const { client, service, info } = setup(async (input) =>
      input.ids
        .filter((id) => id !== '2')
        .map((id) => ({ ...INFO, ref: { platform: input.platform, id } })),
    );
    const ids = Array.from({ length: 150 }, (_, index) => String(index + 1));
    service.want([
      ...ids.map((id) => ({ platform: 'wy' as const, id })),
      { platform: 'tx', id: '000l6b9v0OZO45' },
    ]);
    service.want([{ platform: 'wy', id: '1' }]);
    await settle();
    expect(client.tracks.mock.calls.map(([input]) => [input.platform, input.ids.length])).toEqual([
      ['wy', 100],
      ['wy', 50],
      ['tx', 1],
    ]);
    expect(info().get('wy:1')?.title).toBe('因为爱情');
    expect(info().get('wy:2')).toBeNull();
    expect(info().get('tx:000l6b9v0OZO45')?.ref.platform).toBe('tx');
    service.want([{ platform: 'wy', id: '2' }]);
    expect(client.tracks).toHaveBeenCalledTimes(3);
  });

  it('同一个任务里分几次要的曲目合成一个请求，展示信息只更新一次', async () => {
    const { store, client, service } = setup(async (input) =>
      input.ids.map((id) => ({ ...INFO, ref: { platform: input.platform, id } })),
    );
    const updates = vi.fn();
    onTestFinished(store.sub(onlineTracksAtom, updates));
    for (const id of ['1', '2', '3']) service.want([{ platform: 'wy', id }]);
    await settle();
    expect(client.tracks.mock.calls.map(([input]) => input.ids)).toEqual([['1', '2', '3']]);
    expect(updates).toHaveBeenCalledTimes(1);
  });

  it('取不到时不记成没有，下次再要会重取', async () => {
    const { client, service, info } = setup(async () => {
      throw new Error('后端暂不可用');
    });
    service.want([{ platform: 'wy', id: '64317' }]);
    await settle();
    expect(info().has('wy:64317')).toBe(false);
    client.tracks.mockResolvedValueOnce([INFO]);
    service.want([{ platform: 'wy', id: '64317' }]);
    await settle();
    expect(info().get('wy:64317')?.title).toBe('因为爱情');
  });

  it('后端还没连上时取不到的，连上后自己再取一次，不等页面再要', async () => {
    const store = createStore();
    const port = atom<number | null>(null);
    const client = {
      tracks: vi.fn<MusicClient['tracks']>(async () => {
        throw new Error('本地后端尚未连接');
      }),
    };
    const service = startOnlineTracks(store, client, port);
    onTestFinished(() => service.dispose());
    service.want([{ platform: 'wy', id: '64317' }]);
    await settle();
    expect(store.get(onlineTracksAtom).has('wy:64317')).toBe(false);
    client.tracks.mockResolvedValue([INFO]);
    store.set(port, 51234);
    await settle();
    expect(store.get(onlineTracksAtom).get('wy:64317')?.title).toBe('因为爱情');
    expect(client.tracks).toHaveBeenCalledTimes(2);
    // 已取到的不因换端口重取。
    store.set(port, 51235);
    await settle();
    expect(client.tracks).toHaveBeenCalledTimes(2);
  });

  it('手上已有的展示信息直接记下，之后不再向后端要', async () => {
    const { client, service, info } = setup(async () => []);
    service.remember([INFO]);
    expect(info().get('wy:64317')?.title).toBe('因为爱情');
    service.want([{ platform: 'wy', id: '64317' }]);
    await settle();
    expect(client.tracks).not.toHaveBeenCalled();
  });

  it('搜到的 MV 没有清晰度，不当作完整的信息记下，仍向后端取；带清晰度的照常记下', async () => {
    const found: MusicTrack = { ...INFO, ref: { platform: 'wy', id: 'mv_7' }, album: null };
    const whole: MusicTrack = { ...found, video: { qualities: [720, 1080] } };
    const { client, service, info } = setup(async () => [whole]);
    service.remember([found]);
    service.want([found.ref]);
    await settle();
    expect(client.tracks).toHaveBeenCalledTimes(1);
    expect(info().get('wy:mv_7')?.video).toEqual({ qualities: [720, 1080] });
    // 再次搜到同一支时，不把取到的清晰度盖掉
    service.remember([found]);
    expect(info().get('wy:mv_7')?.video).toEqual({ qualities: [720, 1080] });
  });

  it('Apple 图床封面按请求边长向上取整到 2 的幂档，最大 1024', () => {
    const url = 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/600x600bb.jpg';
    expect(onlineCoverUrl(url)).toBe(url);
    expect(onlineCoverUrl(url, 80)).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/128x128bb.jpg',
    );
    expect(onlineCoverUrl(url, 200)).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/256x256bb.jpg',
    );
    expect(onlineCoverUrl(url, 2000)).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JAY.jpg/1024x1024bb.jpg',
    );
  });

  it('Apple 图床改边长时保留裁切方式、标题语言与宽高比', () => {
    const base = 'https://is1-ssl.mzstatic.com/image/thumb/Features/v4/a/cover.png';
    expect(onlineCoverUrl(`${base}/600x600cc.jpg`, 400)).toBe(`${base}/512x512cc.jpg`);
    expect(onlineCoverUrl(`${base}/600x600SC.DN02.jpg?l=zh-Hans`, 100)).toBe(
      `${base}/128x128SC.DN02.jpg?l=zh-Hans`,
    );
    // 视频画面按短边取：256 是高
    expect(onlineCoverUrl(`${base}/960x540mv.jpg`, 200)).toBe(`${base}/455x256mv.jpg`);
  });

  it('Apple Music 的歌曲封面能得出电台封面，缩小后外框还在；视频画面与其他平台没有', () => {
    const base = 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/a/cover.jpg';
    const station = stationCoverUrl(`${base}/600x600bb.jpg`);
    expect(station).toBe(`${base}/600x600AM.RSSB04.jpg`);
    expect(onlineCoverUrl(station ?? '', 40)).toBe(`${base}/128x128AM.RSSB04.jpg`);
    expect(stationCoverUrl(`${base}/960x540mv.jpg`)).toBeNull();
    expect(stationCoverUrl('https://p1.music.126.net/a/600x600bb.jpg')).toBeNull();
    expect(stationCoverUrl(null)).toBeNull();
  });
});
