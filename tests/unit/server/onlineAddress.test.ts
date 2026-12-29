import { describe, expect, it } from 'vitest';
import { onlineAddress, readOnlineAddress } from '../../../src/server/onlineAddress.ts';

describe('在线曲目的占位地址', () => {
  it('按档位取扩展名，解析回端口、身份与档位', () => {
    const ref = { platform: 'wy', id: '64317' } as const;
    expect(onlineAddress(51234, ref, '320k')).toBe(
      'http://127.0.0.1:51234/music/stream/wy/64317.mp3?q=320k',
    );
    expect(onlineAddress(51234, ref, 'flac24bit')).toBe(
      'http://127.0.0.1:51234/music/stream/wy/64317.flac?q=flac24bit',
    );
    for (const quality of ['128k', '320k', 'flac', 'flac24bit'] as const) {
      const address = onlineAddress(9, { platform: 'tx', id: '000l6b9v0OZO45' }, quality);
      expect(address && readOnlineAddress(address)).toEqual({
        port: 9,
        ref: { platform: 'tx', id: '000l6b9v0OZO45' },
        quality,
      });
    }
  });

  it('平台声明了扩展名时用它，解析回来带着它，改写端口时沿用', () => {
    const ref = { platform: 'bl', id: 'BV1PPYk6jEQr_41871804935' } as const;
    const address = onlineAddress(9, ref, '128k', 'm4a');
    expect(address).toBe('http://127.0.0.1:9/music/stream/bl/BV1PPYk6jEQr_41871804935.m4a?q=128k');
    const read = address && readOnlineAddress(address);
    expect(read).toEqual({ port: 9, ref, quality: '128k', extension: 'm4a' });
    expect(read && onlineAddress(10, read.ref, read.quality, read.extension)).toMatch(
      /:10\/music\/stream\/bl\/BV1PPYk6jEQr_41871804935\.m4a\?q=128k$/,
    );
  });

  it('MV 的地址总用 m4a：fb2k 按 audio/mp4 读音视频同在的 MP4', () => {
    const ref = { platform: 'wy', id: 'mv_5404646' } as const;
    const address = onlineAddress(9, ref, 'flac');
    expect(address).toBe('http://127.0.0.1:9/music/stream/wy/mv_5404646.m4a?q=flac');
    expect(address && readOnlineAddress(address)).toEqual({
      port: 9,
      ref,
      quality: 'flac',
      extension: 'm4a',
    });
  });

  it('空间混音与立体声回退档位独立，旧地址不带混音参数', () => {
    const ref = { platform: 'am', id: '1729' } as const;
    const plain = onlineAddress(5140, ref, 'flac24bit', 'm4a');
    expect(onlineAddress(5140, ref, 'flac24bit', 'm4a', 'stereo')).toBe(plain);
    for (const mix of ['binaural', 'downmix'] as const) {
      const url = onlineAddress(5140, ref, 'flac24bit', 'm4a', mix);
      expect(url).toBe(`${plain}&mix=${mix}`);
      expect(readOnlineAddress(url!)).toEqual({
        port: 5140,
        ref,
        quality: 'flac24bit',
        extension: 'm4a',
        mix,
      });
    }
    const mv = { ...ref, id: 'mv_1729' };
    expect(onlineAddress(5140, mv, 'flac', 'm4a', 'binaural')).toBe(
      onlineAddress(5140, mv, 'flac', 'm4a'),
    );
  });

  it.each([
    'am/7.m4a?q=320k&rg=0',
    'am/7.m4a?q=320k&rg=1&rg=1',
    'am/7.m4a?q=320k&rg=1&hold=check',
    'am/mv_7.m4a?q=320k&rg=1',
    'am/7.flac?q=flac&rg=1',
    'am/7.mp3?q=320k&rg=1',
    'wy/7.m4a?q=320k&rg=1',
    'am/7.m4a?q=320k&mix=atmos',
    'am/7.m4a?q=320k&mix=stereo',
    'am/7.m4a?q=320k&mix=binaural&mix=downmix',
    'am/7.m4a?q=320k&mix=binaural&hold=open',
    'am/7.m4a?q=320k&mix=downmix&resume=new',
    'am/7.m4a?q=320k&mix=downmix&q=flac',
    'am/mv_7.m4a?q=320k&mix=downmix',
    'am/7.flac?q=320k&mix=downmix',
    'bl/7.m4a?q=320k&mix=binaural',
  ])('混音参数不能用于其他媒体，也不能冒充后端通知：%s', (suffix) => {
    expect(readOnlineAddress(`http://127.0.0.1:5140/music/stream/${suffix}`)).toBeNull();
  });

  it('只有开启均衡的 Apple 歌曲携带增益请求，音质和混音保留各自的含义', () => {
    const ref = { platform: 'am', id: '927' } as const;
    const path = onlineAddress(9, ref, 'flac', 'm4a', 'binaural', true);
    expect(path).toBe('http://127.0.0.1:9/music/stream/am/927.m4a?q=flac&mix=binaural&rg=1');
    expect(readOnlineAddress(path!)).toEqual({
      port: 9,
      ref,
      quality: 'flac',
      extension: 'm4a',
      mix: 'binaural',
      loudness: true,
    });
    expect(onlineAddress(9, ref, 'flac', 'm4a', 'stereo', true)).toContain('?q=flac&rg=1');
    expect(onlineAddress(9, { ...ref, id: 'mv_927' }, 'flac', 'm4a', 'stereo', true)).not.toContain(
      'rg=',
    );
    expect(
      onlineAddress(9, { ...ref, platform: 'bl' }, 'flac', 'm4a', 'stereo', true),
    ).not.toContain('rg=');
  });

  it('ID 放不进地址时不拼', () => {
    for (const id of ['', 'a/b', 'a b', '曲目', 'x'.repeat(65)])
      expect(onlineAddress(9, { platform: 'wy', id }, '128k')).toBeNull();
  });

  it.each([
    'E:\\Music\\a.flac',
    'file:///E:/Music/a.flac',
    'http://radio.example.test/stream',
    'https://127.0.0.1:9/music/stream/wy/7.mp3?q=320k',
    'http://localhost:9/music/stream/wy/7.mp3?q=320k',
    'http://127.0.0.1/music/stream/wy/7.mp3?q=320k',
    'http://127.0.0.1:9/music/stream/xx/7.mp3?q=320k',
    'http://127.0.0.1:9/music/stream/wy/7.ogg?q=320k',
    'http://127.0.0.1:9/music/stream/wy/7.mp3',
    'http://127.0.0.1:9/music/stream/wy/7.mp3?q=192k',
    'http://127.0.0.1:9/music/stream/wy/7.mp3?q=320k&x=1',
    'http://127.0.0.1:9/music/stream/wy/7.mp3?q=320k#a',
    'http://127.0.0.1:9/music/other/wy/7.mp3?q=320k',
  ])('不是占位地址：%s', (path) => {
    expect(readOnlineAddress(path)).toBeNull();
  });
});
