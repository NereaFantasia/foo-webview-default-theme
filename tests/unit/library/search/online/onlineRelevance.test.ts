import { describe, expect, it } from 'vitest';
import {
  bestOnlineMatch,
  relevantFirst,
} from '../../../../../src/library/search/online/onlineRelevance.ts';
import { musicAlbum, musicArtist, musicTrack } from '../../../../fixtures/music.ts';

const by = (name: string) => [{ ref: null, name }];
const ids = (items: readonly { readonly ref: { readonly id: string } }[]) =>
  items.map((item) => item.ref.id);

describe('在线曲目的次序', () => {
  it('不含查询词的推荐曲目排到页尾，其余保持平台的次序', () => {
    const page = [
      musicTrack('1', { title: '晴天', artists: by('周杰伦') }),
      musicTrack('2', { title: '发如雪', artists: by('周杰伦') }),
      musicTrack('3', { title: '晴天 (Live)', artists: by('周杰伦') }),
      musicTrack('4', { title: '江南', artists: by('林俊杰') }),
      musicTrack('5', { title: '晴天', artists: by('刘瑞琦') }),
    ];
    expect(ids(relevantFirst('晴天', page))).toEqual(['1', '3', '5', '2', '4']);
  });

  it('几个词分别落在曲名与艺人上也算命中，大小写、全角与撇号不计', () => {
    const page = [
      musicTrack('1', { title: '光辉岁月', artists: by('BEYOND') }),
      musicTrack('2', { title: '海阔天空', artists: by('ＢＥＹＯＮＤ') }),
      musicTrack('3', { title: '海阔天空', artists: by('信乐团') }),
    ];
    expect(ids(relevantFirst('海阔天空 beyond', page))).toEqual(['2', '1', '3']);
    const swift = [
      musicTrack('1', { title: 'Style' }),
      musicTrack('2', { title: 'Love Story (Taylor’s Version)' }),
    ];
    expect(ids(relevantFirst("taylor's version", swift))).toEqual(['2', '1']);
  });

  it('别名与专辑名命中的不算无关', () => {
    const page = [
      musicTrack('1', { title: 'ヤキモチ', aliases: ['《起风了》原曲'] }),
      musicTrack('2', { title: '别的歌' }),
      musicTrack('3', { title: '海底', album: { ref: null, title: '起风了' } }),
    ];
    expect(ids(relevantFirst('起风了', page))).toEqual(['1', '3', '2']);
  });

  it('按歌词、拼音或错别字查到的多数不含查询词，次序不变', () => {
    const page = [
      musicTrack('1', { title: '晴天' }),
      musicTrack('2', { title: '晴天 (Live)' }),
      musicTrack('3', { title: '像晴天像雨天' }),
      musicTrack('4', { title: '故事的小黄花' }),
    ];
    expect(relevantFirst('qingtian', page)).toBe(page);
    expect(ids(relevantFirst('故事的小黄花', page))).toEqual(['1', '2', '3', '4']);
  });

  it('艺人、专辑与歌单不重排', () => {
    const artists = [musicArtist('1', { name: '周杰伦' }), musicArtist('2', { name: '晴天' })];
    expect(relevantFirst('晴天', artists)).toBe(artists);
  });
});

describe('在线结果的最佳匹配', () => {
  const singer = [musicArtist('a', { name: '陈奕迅' })];

  it('曲目与专辑同名时选曲目', () => {
    const best = bestOnlineMatch(
      '孤勇者',
      singer,
      [musicTrack('t', { title: '孤勇者' })],
      [musicAlbum('b', { title: '孤勇者' })],
    );
    expect(best).toMatchObject({ kind: 'track', item: { title: '孤勇者' } });
  });

  it('按专辑名查时选专辑，按艺人名查时选艺人', () => {
    const tracks = [musicTrack('t', { title: '爱在西元前' })];
    const albums = [musicAlbum('b', { title: '范特西' })];
    expect(bestOnlineMatch('范特西', singer, tracks, albums)?.kind).toBe('album');
    expect(bestOnlineMatch('陈奕迅', singer, tracks, albums)?.kind).toBe('artist');
  });

  it('哪一类都没有时为 null', () => {
    expect(bestOnlineMatch('x', [], [], [])).toBeNull();
  });
});
