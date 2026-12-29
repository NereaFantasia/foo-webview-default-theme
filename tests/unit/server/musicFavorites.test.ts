import { describe, expect, it } from 'vitest';
import {
  favoriteKeyOf,
  readFavoriteKeys,
  readAccountFavoriteKeys,
  readAccountFavoriteList,
  readFavoriteList,
  readFavoriteRemoved,
  readFavoriteStamps,
} from '../../../src/server/musicFavorites.ts';
import { musicAlbum, musicTrack } from '../../fixtures/music.ts';

const EMPTY = { track: [], album: [], artist: [], playlist: [] };

describe('本地收藏的协议读取', () => {
  it('键表：每类一个数组，每行是平台、ID、收藏时间；重复、缺类、多类、坏行都不要', () => {
    const keys = {
      ...EMPTY,
      track: [
        ['wy', '1', 5],
        ['wy', '2', 3],
      ],
      album: [['wy', '1', 9]],
    };
    expect(readFavoriteKeys(keys)).toEqual(keys);
    for (const bad of [
      {
        ...EMPTY,
        track: [
          ['wy', '1', 5],
          ['wy', '1', 6],
        ],
      },
      { track: [], album: [], artist: [] },
      { ...EMPTY, radio: [] },
      { ...EMPTY, track: [['xx', '1', 5]] },
      { ...EMPTY, track: [['wy', '', 5]] },
      { ...EMPTY, track: [['wy', '1', -1]] },
      { ...EMPTY, track: [['wy', '1']] },
      { ...EMPTY, track: 'none' },
    ])
      expect(readFavoriteKeys(bad)).toBeNull();
  });

  it('同一个 ID 在不同类里是两条，各类的键互不影响', () => {
    expect(favoriteKeyOf('track', { platform: 'wy', id: '1' })).not.toBe(
      favoriteKeyOf('album', { platform: 'wy', id: '1' }),
    );
  });

  it('一页条目：只收请求的那一类，重复或坏条目整页不要，对象只留协议里的字段', () => {
    const entry = (kind: string, item: unknown, addedAt = 1) => ({ kind, item, addedAt });
    const page = {
      items: [entry('track', { ...musicTrack('1'), extra: 'x' })],
      nextCursor: null,
      total: 1,
    };
    expect(readFavoriteList(page, 'track')).toEqual({
      items: [{ kind: 'track', item: musicTrack('1'), addedAt: 1 }],
      nextCursor: null,
      total: 1,
    });
    expect(readFavoriteList(page, 'album')).toBeNull();
    for (const items of [
      [entry('track', musicTrack('1')), entry('track', musicTrack('1'))],
      [entry('track', { title: '缺字段' })],
      [entry('track', musicTrack('1'), -1)],
      [entry('album', musicAlbum('1'))],
    ])
      expect(readFavoriteList({ items, nextCursor: null, total: 1 }, 'track')).toBeNull();
    expect(readFavoriteList({ ...page, nextCursor: 'has space' }, 'track')).toBeNull();
    expect(readFavoriteList({ ...page, total: -1 }, 'track')).toBeNull();
  });

  it('账号收藏的身份：四类都要有，同一类里重复的只留一个，空串或缺一类整份不要', () => {
    const keys = { track: ['1', '1'], album: [], artist: ['2'], playlist: [] };
    expect(readAccountFavoriteKeys(keys)).toEqual({ ...keys, track: ['1'] });
    expect(readAccountFavoriteKeys({ ...keys, track: [''] })).toBeNull();
    expect(readAccountFavoriteKeys({ track: [], album: [], artist: [] })).toBeNull();
    expect(readAccountFavoriteKeys({ ...keys, created: ['9', '9'] })).toEqual({
      ...keys,
      track: ['1'],
      created: ['9'],
    });
    expect(readAccountFavoriteKeys({ ...keys, created: [9] })).toBeNull();
  });

  it('账号收藏的一页允许没有收藏时间，本机收藏不允许', () => {
    const page = {
      items: [{ kind: 'track', item: musicTrack('1'), addedAt: null }],
      nextCursor: '1',
      total: 2,
    };
    expect(readAccountFavoriteList(page, 'track')).toEqual(page);
    expect(readFavoriteList(page, 'track')).toBeNull();
  });

  it('自建标记只在账号收藏里认，值只能是 true', () => {
    const entry = { kind: 'track', item: musicTrack('1'), addedAt: 1 };
    const page = (created: unknown) => ({
      items: [{ ...entry, created }],
      nextCursor: null,
      total: 1,
    });
    expect(readAccountFavoriteList(page(true), 'track')?.items[0]?.created).toBe(true);
    expect(readAccountFavoriteList(page(false), 'track')).toBeNull();
    expect(readFavoriteList(page(true), 'track')).toBeNull();
  });

  it('各项的收藏时间与取消数：形状不对不要', () => {
    expect(readFavoriteStamps([{ ref: { platform: 'wy', id: '1' }, addedAt: 3 }])).toEqual([
      { ref: { platform: 'wy', id: '1' }, addedAt: 3 },
    ]);
    expect(readFavoriteStamps([{ ref: { platform: 'wy' }, addedAt: 3 }])).toBeNull();
    expect(readFavoriteStamps([{ ref: { platform: 'wy', id: '1' }, addedAt: 1.5 }])).toBeNull();
    expect(readFavoriteStamps(Array.from({ length: 101 }, () => ({})))).toBeNull();
    expect(readFavoriteRemoved({ removed: 2 })).toBe(2);
    for (const bad of [{ removed: -1 }, { removed: 101 }, { removed: '1' }, null, {}])
      expect(readFavoriteRemoved(bad)).toBeNull();
  });
});
