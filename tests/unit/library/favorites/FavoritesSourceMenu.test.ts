import { describe, expect, it } from 'vitest';
import {
  accountSources,
  currentSource,
  tabsOf,
} from '../../../../src/library/favorites/FavoritesSourceMenu.tsx';
import type { MusicStatusRead } from '../../../../src/playback/musicStatus.ts';
import { musicStatusSources } from '../../../fixtures/music.ts';

/** 网易云登录着、声明能读账号收藏时的状态；`favorites` 为假时网易云不声明 */
function status(signedIn: boolean, favorites = true): MusicStatusRead {
  const sources = musicStatusSources(
    ['wy', 'tx'],
    signedIn ? { nickname: '听众', vip: false } : null,
  ).map((source) =>
    source.platform === 'wy' && favorites
      ? { ...source, capabilities: { ...source.capabilities, favorites: ['track' as const] } }
      : source,
  );
  return {
    status: 'ready',
    music: {
      platforms: ['wy', 'tx'],
      sources,
      ncm: 'loaded',
      lx: 'unconfigured',
      lxServer: null,
      lxHosted: false,
      unblock: false,
    },
  };
}

describe('收藏页的来源', () => {
  it('只有已登录、能读账号收藏的平台可选', () => {
    expect(accountSources(status(true))).toEqual([
      {
        platform: 'wy',
        library: false,
        logo: null,
        kinds: ['track'],
        videos: false,
      },
    ]);
    expect(accountSources(status(false))).toEqual([]);
    expect(accountSources(status(true, false))).toEqual([]);
    expect(accountSources({ status: 'unknown' })).toEqual([]);
  });

  it('曲目是视频的平台标出来，收藏页按收藏夹显示它', () => {
    const read = status(true);
    if (read.status !== 'ready') throw new Error('状态没就绪');
    const sources = read.music.sources.map((source) => ({
      ...source,
      capabilities: { ...source.capabilities, videos: true as const },
    }));
    expect(accountSources({ ...read, music: { ...read.music, sources } })).toMatchObject([
      { platform: 'wy', videos: true },
    ]);
  });

  it('收藏与资料库分开的平台仍是一项，看的是资料库的种类，另有首页', () => {
    const read = status(true);
    if (read.status !== 'ready') throw new Error('状态没就绪');
    const sources = read.music.sources.map((source) => ({
      ...source,
      capabilities: { ...source.capabilities, library: ['track', 'artist'] as const },
    }));
    const found = accountSources({ ...read, music: { ...read.music, sources } });
    expect(found).toMatchObject([{ platform: 'wy', library: true, kinds: ['track', 'artist'] }]);
    expect(tabsOf(found[0] ?? null)).toEqual(['overview', 'tracks', 'artists']);
    // 没分开的平台与本地收藏没有首页
    expect(tabsOf(accountSources(read)[0] ?? null)).toEqual(['tracks']);
    expect(tabsOf(null)).toEqual(['tracks', 'albums', 'artists', 'playlists']);
  });

  it('没选过时看第一个能看的平台，没有就看本地；选的平台退出后同样回到缺省', () => {
    const wy = accountSources(status(true));
    expect(currentSource(null, wy)).toBe('wy');
    expect(currentSource(null, [])).toBe('local');
    expect(currentSource('local', wy)).toBe('local');
    expect(currentSource('wy', [])).toBe('local');
  });

  it('没选过时先看首选平台的收藏，它没登录时看第一个能看的；选过的不受影响', () => {
    const [wy] = accountSources(status(true));
    if (!wy) throw new Error('没有网易云');
    const both = [wy, { ...wy, platform: 'am', library: true } as const];
    expect(currentSource(null, both, 'am')).toBe('am');
    expect(currentSource(null, both, 'tx')).toBe('wy');
    expect(currentSource('wy', both, 'am')).toBe('wy');
  });
});
