import { describe, expect, it } from 'vitest';
import {
  readMusicCategories,
  readMusicCategoryPage,
  type MusicCategoryPage,
} from '../../../src/server/musicCategory.ts';
import { musicAlbum, musicTrack } from '../../fixtures/music.ts';

const REF = { platform: 'am', id: '1' } as const;
const PAGE: MusicCategoryPage = {
  banners: [],
  groups: [
    { id: '0', title: '热门歌曲', kind: 'tracks', tracks: [musicTrack('1')] },
    {
      id: '1',
      title: '经典专辑',
      kind: 'objects',
      items: [{ kind: 'album', album: musicAlbum('2') }],
    },
  ],
};

describe('类别的答复', () => {
  it('类别要有名字，配图可以没有；同一个类别出现两次时整份不收', () => {
    const list = [{ ref: REF, title: '国语流行', image: null }];
    expect(readMusicCategories(list)).toEqual(list);
    expect(readMusicCategories([...list, ...list])).toBeNull();
    expect(readMusicCategories([{ ...list[0], title: ' ' }])).toBeNull();
    expect(readMusicCategories([{ ...list[0], image: 'javascript:1' }])).toBeNull();
  });

  it('类别页的两种组照原样读出；空的组、重复的组与不认识的种类整份不收', () => {
    expect(readMusicCategoryPage(PAGE)).toEqual(PAGE);
    const [songs, albums] = PAGE.groups;
    for (const groups of [
      [{ ...songs, tracks: [] }],
      [{ ...albums, items: [] }],
      [songs, songs],
      [{ ...songs, kind: 'artists' }],
    ])
      expect(readMusicCategoryPage({ banners: [], groups })).toBeNull();
  });
});
