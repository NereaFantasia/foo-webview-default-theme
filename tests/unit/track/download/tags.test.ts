import { describe, expect, it } from 'vitest';
import type { MusicPlatform, MusicTrack } from '../../../../src/server/musicObjects.ts';
import {
  canDownload,
  downloadTags,
  formatKeyTag,
  parseSourceMark,
  type DownloadAbout,
} from '../../../../src/track/download/tags.ts';

/** 只有必填字段的曲目 */
const BARE: MusicTrack = {
  ref: { platform: 'wy', id: '186016' },
  title: '晴天',
  subtitle: null,
  artists: [],
  album: null,
  durationMs: null,
  artwork: null,
  qualities: ['flac'],
  access: null,
};

const TRACK: MusicTrack = {
  ...BARE,
  artists: [
    { ref: null, name: '周杰伦' },
    { ref: null, name: '杨瑞代' },
  ],
  album: { ref: null, title: '叶惠美' },
  releaseDate: '2003-07-31',
  disc: 1,
  trackNumber: 3,
};

const ABOUT: DownloadAbout = {
  genres: ['华语流行', '摇滚'],
  language: null,
  locale: 'zh-Hans',
  bpm: 137,
  editions: ['Dolby Atmos', 'Apple Digital Master'],
  analysis: {
    key: { tonic: 'G', mode: 'major' },
    endKey: null,
    loudness: -9.5,
    loudnessRange: 5.2,
    truePeak: -0.2,
    traits: { energy: 0.6 },
    vocals: [],
  },
  release: {
    albumArtists: ['发行专辑艺人'],
    label: '杰威尔音乐',
    isrc: 'TWK970300103',
    upc: '00602517000001',
    copyright: '℗ 2003 JVR Music',
  },
};

describe('下载文件的标签', () => {
  it('写曲目信息与来源标记；专辑名与专辑艺人以专辑为准，没有专辑时依次回退到曲目介绍与首位艺人', () => {
    expect(downloadTags(TRACK)).toEqual({
      TITLE: ['晴天'],
      ARTIST: ['周杰伦', '杨瑞代'],
      ALBUM: ['叶惠美'],
      'ALBUM ARTIST': ['周杰伦'],
      TRACKNUMBER: ['3'],
      DISCNUMBER: ['1'],
      DATE: ['2003-07-31'],
      ONLINE_PLATFORM: ['网易云音乐'],
      ONLINE_SOURCE: ['wy:186016'],
    });
    const album = { title: '叶惠美 (豪华版)', artists: [{ ref: null, name: '群星' }] };
    expect(downloadTags(TRACK, album, ABOUT)).toMatchObject({
      ALBUM: ['叶惠美 (豪华版)'],
      'ALBUM ARTIST': ['群星'],
    });
    expect(downloadTags(TRACK, null, ABOUT)).toMatchObject({
      'ALBUM ARTIST': ['发行专辑艺人'],
    });
  });

  it('从曲目介绍补全流派、速度、调性、语种、厂牌、ISRC、UPC、版权与母带标记，不写杜比全景声标记', () => {
    const tags = downloadTags({ ...TRACK, ref: { platform: 'am', id: '1440857781' } }, null, ABOUT);
    expect(tags).toEqual({
      TITLE: ['晴天'],
      ARTIST: ['周杰伦', '杨瑞代'],
      ALBUM: ['叶惠美'],
      'ALBUM ARTIST': ['发行专辑艺人'],
      TRACKNUMBER: ['3'],
      DISCNUMBER: ['1'],
      DATE: ['2003-07-31'],
      GENRE: ['华语流行', '摇滚'],
      BPM: ['137'],
      INITIALKEY: ['G'],
      LANGUAGE: ['zh-Hans'],
      LABEL: ['杰威尔音乐'],
      ISRC: ['TWK970300103'],
      UPC: ['00602517000001'],
      COPYRIGHT: ['℗ 2003 JVR Music'],
      APPLE_DIGITAL_MASTER: ['1'],
      ONLINE_PLATFORM: ['Apple Music'],
      ONLINE_SOURCE: ['am:1440857781'],
    });
    expect(tags).not.toHaveProperty('DOLBY_ATMOS');
    expect(formatKeyTag({ tonic: 'B', mode: 'minor' })).toBe('Bm');
    expect(formatKeyTag({ tonic: 'F#', mode: 'major' })).toBe('F#');
    expect(parseSourceMark('am:1440857781')).toEqual({ platform: 'am', id: '1440857781' });
    expect(parseSourceMark('unknown:1')).toBeNull();
    expect(parseSourceMark('invalid')).toBeNull();
  });

  it('儿童不宜的曲目写分级标记；平台给了作曲署名时整串写进作曲', () => {
    const tags = downloadTags({ ...TRACK, explicit: true }, null, {
      ...ABOUT,
      composer: '周杰伦 & 方文山',
    });
    expect(tags).toMatchObject({ ITUNESADVISORY: ['1'], COMPOSER: ['周杰伦 & 方文山'] });
  });

  it('没有值的字段不写', () => {
    const tags = downloadTags(BARE);
    expect(Object.keys(tags ?? {})).toEqual(['TITLE', 'ONLINE_PLATFORM', 'ONLINE_SOURCE']);
  });

  it('MV 没有标签；是否可下载取决于已启用平台集合与曲目类型', () => {
    const platforms = new Set<MusicPlatform>(['wy', 'am']);
    expect(canDownload({ platform: 'wy', id: '1' }, platforms)).toBe(true);
    expect(canDownload({ platform: 'am', id: '1' }, platforms)).toBe(true);
    expect(canDownload({ platform: 'kw', id: '1' }, platforms)).toBe(false);
    expect(canDownload({ platform: 'wy', id: 'mv_1' }, platforms)).toBe(false);
    expect(canDownload({ platform: 'am', id: 'mv_1' }, platforms)).toBe(false);
    expect(downloadTags({ ...TRACK, ref: { platform: 'wy', id: 'mv_1' } })).toBeNull();
    expect(downloadTags({ ...TRACK, ref: { platform: 'am', id: 'mv_1' } })).toBeNull();
  });
});
