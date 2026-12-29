import { describe, expect, it } from 'vitest';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import {
  categorySubject,
  defaultTransition,
  favoritesSubject,
  onlineAlbumsSubject,
  onlineListSubject,
  placeName,
  readCategorySubject,
  readFavoritesSubject,
  readOnlineAlbumsSubject,
  readOnlineListSubject,
  samePlace,
  readSearchSubject,
  searchSubject,
} from '../../../src/nav/places.ts';

describe('places', () => {
  it('同一种页面、同一个主体才算同一个地点；没有主体与主体为空不同', () => {
    expect(samePlace({ id: 'albums' }, { id: 'albums' })).toBe(true);
    expect(samePlace({ id: 'album', subject: 'a' }, { id: 'album', subject: 'a' })).toBe(true);
    expect(samePlace({ id: 'album', subject: 'a' }, { id: 'album', subject: 'b' })).toBe(false);
    expect(samePlace({ id: 'playlist' }, { id: 'playlist', subject: '' })).toBe(false);
    expect(samePlace({ id: 'albums' }, { id: 'artists' })).toBe(false);
  });

  it('一级地点缺省用页面刷新，二级地点用深入；播放列表页按一级记', () => {
    expect(defaultTransition('albums')).toBe('refresh');
    expect(defaultTransition('settings')).toBe('refresh');
    expect(defaultTransition('playlist')).toBe('refresh');
    expect(defaultTransition('album')).toBe('drill');
    expect(defaultTransition('artists')).toBe('refresh');
    expect(defaultTransition('search')).toBe('drill');
  });

  it('给人看的名字：带主体的写主体，专辑只写专辑名，其余写地点名', () => {
    const t = createTranslate(zhCN, {});
    const albumKey = ['Modal Soul', 'Nujabes'].join(String.fromCharCode(0));
    expect(placeName({ id: 'albums' }, t)).toBe('专辑');
    expect(placeName({ id: 'song', subject: '["E:/a.flac","Feather"]' }, t)).toBe('Feather');
    expect(placeName({ id: 'song', subject: '损坏' }, t)).toBe('单曲');
    expect(placeName({ id: 'album', subject: albumKey }, t)).toBe('Modal Soul');
    // 按归并字符串归并的专辑键是 NUL 加求出的值
    expect(placeName({ id: 'album', subject: `${String.fromCharCode(0)}Modal Soul` }, t)).toBe(
      'Modal Soul',
    );
    expect(placeName({ id: 'artists', subject: 'Nujabes' }, t)).toBe('Nujabes');
    expect(placeName({ id: 'search', subject: 'feather' }, t)).toBe('feather');
    const albums = searchSubject({ text: 'feather', category: 'albums', scope: 'online' });
    expect(placeName({ id: 'search', subject: albums }, t)).toBe('feather · 专辑');
    expect(placeName({ id: 'playlist', subject: '0:Rock' }, t)).toBe('播放列表');
  });

  it('收藏主体带来源与页签；没有主体、认不出或多出一段时答 null，名字仍写「收藏」', () => {
    const NUL = String.fromCharCode(0);
    const albums = { source: 'wy', tab: 'albums' } as const;
    const subject = favoritesSubject(albums);
    expect(readFavoritesSubject(subject)).toEqual(albums);
    for (const bad of [undefined, '', 'wy', `wy${NUL}mvs`, `spotify${NUL}albums`, subject + NUL])
      expect(readFavoritesSubject(bad)).toBeNull();
    expect(placeName({ id: 'favorites', subject }, createTranslate(zhCN, {}))).toBe('收藏');
  });

  it('搜索主体带分类与范围，都是「全部」时只写查询词；写着不认识的范围时按「全部」读', () => {
    const NUL = String.fromCharCode(0);
    const all = { text: 'feather', category: 'all', scope: 'all' } as const;
    expect(searchSubject(all)).toBe('feather');
    expect(readSearchSubject('feather')).toEqual(all);
    for (const scope of ['all', 'library', 'online'] as const) {
      const mvs = { text: 'feather', category: 'mvs', scope } as const;
      expect(readSearchSubject(searchSubject(mvs))).toEqual(mvs);
    }
    expect(readSearchSubject(`feather${NUL}albums${NUL}elsewhere`)).toEqual({
      text: 'feather',
      category: 'albums',
      scope: 'all',
    });
  });

  it('在线列表的主体带平台、种类、ID 与名字，读回时形状不对的不认；名字只给人看', () => {
    const t = createTranslate(zhCN, {});
    const list = {
      kind: 'album',
      ref: { platform: 'wy', id: '3426887' },
      title: 'Modal Soul',
    } as const;
    const subject = onlineListSubject(list);
    expect(readOnlineListSubject(subject)).toEqual(list);
    expect(placeName({ id: 'onlineList', subject }, t)).toBe('Modal Soul');
    expect(
      placeName({ id: 'onlineList', subject: onlineListSubject({ ...list, title: '' }) }, t),
    ).toBe('在线列表');
    expect(defaultTransition('onlineList')).toBe('drill');
    for (const bad of [
      '',
      'Modal Soul',
      JSON.stringify(['wy', 'track', '1', 'x']),
      JSON.stringify(['qq', 'album', '1', 'x']),
      JSON.stringify(['wy', 'album', '', 'x']),
      JSON.stringify(['wy', 'album', '1']),
      JSON.stringify(['wy', 'album', '1', 2]),
      JSON.stringify(['wy', 'album', '1', 'x', '']),
      JSON.stringify(['wy', 'album', '1', 'x', 3]),
    ])
      expect(readOnlineListSubject(bad)).toBeNull();
  });

  it('在线列表可以带进来时要定位的曲目，读回时一并带上', () => {
    const list = {
      kind: 'playlist',
      ref: { platform: 'bl', id: 'season_6142581' },
      title: 'C师傅直播回放',
      focus: 'BV1xx_123',
    } as const;
    expect(readOnlineListSubject(onlineListSubject(list))).toEqual(list);
  });

  it('在线列表可以记下是从资料库打开的，读回时一并带上；没有这一项的不受影响', () => {
    const list = {
      kind: 'album',
      ref: { platform: 'am', id: '1517833075' },
      title: 'Gnossiennes',
      library: true,
    } as const;
    expect(readOnlineListSubject(onlineListSubject(list))).toEqual(list);
    expect(readOnlineListSubject(onlineListSubject({ ...list, focus: '1' }))).toEqual({
      ...list,
      focus: '1',
    });
    for (const bad of [
      ['am', 'album', '1', 'x', null],
      ['am', 'album', '1', 'x', null, false],
      ['am', 'album', '1', 'x', null, true, 1],
    ])
      expect(readOnlineListSubject(JSON.stringify(bad))).toBeNull();
  });

  it('类别的主体带平台、类别与名字，读回时形状不对的不认', () => {
    const t = createTranslate(zhCN, {});
    const category = { ref: { platform: 'am', id: '1019400042' }, title: '国语流行' } as const;
    const subject = categorySubject(category);
    expect(readCategorySubject(subject)).toEqual(category);
    expect(placeName({ id: 'category', subject }, t)).toBe('国语流行');
    expect(placeName({ id: 'category', subject: 'x' }, t)).toBe('类别');
    expect(defaultTransition('category')).toBe('drill');
    for (const bad of ['', '[]', '["am","1"]', '["??","1","国语流行"]', '["am","1",2]'])
      expect(readCategorySubject(bad)).toBeNull();
  });

  it('艺人专辑墙的主体带艺人、哪一节与概览里的查找、排序、版本筛选，读回时形状不对的不认', () => {
    const t = createTranslate(zhCN, {});
    const wall = {
      ref: { platform: 'wy', id: '3684' },
      section: 'compilations',
      name: '陈奕迅',
      query: 'live',
      sort: { field: 'name', descending: false },
      versions: ['studio', 'live'],
    } as const;
    const subject = onlineAlbumsSubject(wall);
    expect(readOnlineAlbumsSubject(subject)).toEqual(wall);
    expect(placeName({ id: 'onlineAlbums', subject }, t)).toBe('陈奕迅 合集');
    expect(placeName({ id: 'onlineAlbums', subject: 'x' }, t)).toBe('艺人专辑');
    expect(defaultTransition('onlineAlbums')).toBe('drill');
    const fields = ['wy', '3684', 'albums', '陈奕迅', '', 'date', true, []];
    expect(readOnlineAlbumsSubject(JSON.stringify(fields))).not.toBeNull();
    for (const bad of [
      '',
      'not json',
      JSON.stringify(fields.slice(0, 7)),
      JSON.stringify(['qq', ...fields.slice(1)]),
      JSON.stringify(fields.map((value, index) => (index === 2 ? 'songs' : value))),
      JSON.stringify(fields.map((value, index) => (index === 6 ? 'yes' : value))),
      JSON.stringify(fields.map((value, index) => (index === 7 ? ['karaoke'] : value))),
      JSON.stringify(fields.map((value, index) => (index === 7 ? ['live', 'live'] : value))),
    ])
      expect(readOnlineAlbumsSubject(bad)).toBeNull();
  });
});
