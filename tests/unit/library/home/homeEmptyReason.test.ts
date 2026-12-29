import { describe, expect, it } from 'vitest';
import { homeEmptyReason } from '../../../../src/library/home/homeEmptyReason.ts';
import type { HomePlatform } from '../../../../src/library/home/homeOnline.ts';

const platform = (value: Partial<HomePlatform> & Pick<HomePlatform, 'platform'>): HomePlatform => ({
  logo: null,
  kinds: [],
  areas: [],
  personal: [],
  account: '听众',
  ...value,
});
const apple = platform({
  platform: 'am',
  kinds: ['charts', 'new-tracks'],
  personal: ['for-you', 'album-picks', 'artist-new', 'shelves', 'recent'],
});
const netease = platform({ platform: 'wy', kinds: ['charts'], personal: ['for-you', 'radar'] });
const signedOut = platform({ platform: 'tx', kinds: ['charts'], account: null });

describe('首页一行没有内容的原因', () => {
  it('只看给出自己分组的平台：已在分组里的行说明在哪，不提供的说明不提供', () => {
    const context = { source: 'am', platforms: [apple, netease], statistics: true } as const;
    expect(homeEmptyReason('for-you', context)).toEqual({
      key: 'home.emptyInShelves',
      platform: 'am',
    });
    expect(homeEmptyReason('radar', context)).toEqual({
      key: 'home.emptyNotProvided',
      platform: 'am',
    });
    // 能给、只是此刻没有
    expect(homeEmptyReason('recent-played', context)).toBeNull();
    expect(homeEmptyReason('charts', context)).toBeNull();
  });

  it('全部平台时，平台分组说明选哪个来源才显示', () => {
    const context = { source: 'all', platforms: [netease, apple], statistics: true } as const;
    expect(homeEmptyReason('shelves', context)).toEqual({
      key: 'home.emptyOtherSource',
      platform: 'am',
    });
    expect(homeEmptyReason('radar', context)).toBeNull();
    expect(homeEmptyReason('style', context)).toEqual({ key: 'home.emptyUnsupported' });
  });

  it('没有登录时个人推荐的行提示登录，公共推荐不提示', () => {
    expect(
      homeEmptyReason('for-you', { source: 'all', platforms: [signedOut], statistics: true }),
    ).toEqual({ key: 'home.emptySignIn' });
    const single = { source: 'tx', platforms: [signedOut, apple], statistics: true } as const;
    expect(homeEmptyReason('for-you', single)).toEqual({
      key: 'home.stationSignIn',
      platform: 'tx',
    });
    expect(homeEmptyReason('new-tracks', single)).toEqual({
      key: 'home.emptyNotProvided',
      platform: 'tx',
    });
  });

  it('来自播放统计的行只在确认没有安装组件时说明', () => {
    const context = { source: 'all', platforms: [] } as const;
    expect(homeEmptyReason('gems', { ...context, statistics: false })).toEqual({
      key: 'query.needsPlaycount',
    });
    expect(homeEmptyReason('gems', { ...context, statistics: null })).toBeNull();
    expect(homeEmptyReason('added', { ...context, statistics: false })).toBeNull();
  });
});
