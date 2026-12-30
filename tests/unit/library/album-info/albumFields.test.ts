import { describe, expect, it } from 'vitest';
import {
  albumProposals,
  changesFor,
  folderFacts,
  type AlbumFacts,
  type FieldEdit,
  type AlbumField,
} from '../../../../src/library/album-info/albumFields.ts';
import type { InfoTag } from '../../../../src/track/info/trackInfoModel.ts';

const tags = (values: Record<string, string | string[]>): InfoTag[] =>
  Object.entries(values).map(([name, value]) => ({ name, values: [value].flat() }));
const facts = (patch: Partial<AlbumFacts>): AlbumFacts => ({
  origin: 'mb',
  complete: true,
  editions: false,
  date: null,
  genres: [],
  label: null,
  catalog: null,
  barcode: null,
  artist: null,
  trackNumbers: null,
  ...patch,
});
const review = (
  files: InfoTag[][],
  sources: AlbumFacts[],
  edits: [AlbumField, FieldEdit][] = [],
  written: [string, string][] = [],
) => {
  const proposals = albumProposals(files, sources, new Map(edits), new Map(written));
  return {
    proposals,
    brief: proposals.map(({ field, text, now, on }) => [field, text, now, on]),
  };
};

describe('字段的建议', () => {
  it('几位专辑艺人各写成一个值；连写成一个值的列出来由用户拆开', () => {
    const artist = facts({ origin: 'mb', artist: 'MSR; 浅見武男; YMIR' });
    const blank = review([[]], [artist], [['albumArtist', { on: true }]]);
    expect(changesFor([], 0, blank.proposals)).toEqual([
      { name: 'ALBUM ARTIST', before: [], after: ['MSR', '浅見武男', 'YMIR'] },
    ]);
    const merged = tags({ 'ALBUM ARTIST': 'MSR & 浅見武男, YMIR' });
    expect(review([merged], [artist]).brief).toEqual([
      ['albumArtist', 'MSR; 浅見武男; YMIR', 'MSR & 浅見武男, YMIR', false],
    ]);
    const split = [{ name: 'ALBUM ARTIST', values: ['MSR', '浅見武男', 'YMIR'] }];
    expect(review([split], [artist]).brief).toEqual([]);
    expect(review([tags({ 'ALBUM ARTIST': 'Other' })], [artist]).brief).toEqual([]);
  });

  it('空着的字段缺省勾选，与现有值不同的列出但不勾选', () => {
    const file = tags({ DATE: '2010.09.19', GENRE: 'Game' });
    const { brief } = review(
      [file, file],
      [
        facts({ origin: 'wy', date: '2010-09-19', genres: ['同人作品'] }),
        facts({ label: 'FELT', catalog: 'FELT-001' }),
      ],
    );
    expect(brief).toEqual([
      ['genre', 'Doujin', 'Game', false],
      ['label', 'FELT', null, true],
      ['catalog', 'FELT-001', null, true],
    ]);
  });

  it('曲目没有全部对应的来源，建议都不预先勾选', () => {
    const { brief } = review([[]], [facts({ complete: false, date: '2020-01-26' })]);
    expect(brief).toEqual([['date', '2020-01-26', null, false]]);
  });

  it('文件里只有年份时建议补成完整日期；已有完整日期、来源只有年份时不改', () => {
    expect(review([tags({ DATE: '2020' })], [facts({ date: '2020-01-26' })]).brief).toEqual([
      ['date', '2020-01-26', '2020', false],
    ]);
    expect(review([tags({ DATE: '2020-01-26' })], [facts({ date: '2020' })]).brief).toEqual([]);
  });

  it('日期取 MusicBrainz 的，同一年里取写得更细的；各来源年份不同时不预先勾选', () => {
    const dates = (mb: string, wy: string) =>
      review([[]], [facts({ origin: 'wy', date: wy }), facts({ date: mb })]).brief;
    expect(dates('2010', '2010-09-19')).toEqual([['date', '2010-09-19', null, true]]);
    expect(dates('1959-08-17', '1997-03-25')).toEqual([['date', '1959-08-17', null, false]]);
    // 有几个版本时，MusicBrainz 认出的可能是再版
    const reissue = facts({ editions: true, date: '2020-11-06' });
    const first = facts({ origin: 'wy', date: '2020-01-26' });
    expect(review([[]], [first, reissue]).brief).toEqual([['date', '2020-01-26', null, true]]);
  });

  it('另有编号不同的版本时，厂牌、编号与条码列出但不勾选', () => {
    const { brief } = review(
      [[]],
      [facts({ editions: true, label: 'DGC', catalog: 'DGC-24425', date: '1991-09-24' })],
    );
    expect(brief).toEqual([
      ['date', '1991-09-24', null, true],
      ['label', 'DGC', null, false],
      ['catalog', 'DGC-24425', null, false],
    ]);
  });

  it('排在前面的来源与现有值一致时，后面来源的不同不列', () => {
    const { brief } = review(
      [tags({ DATE: '2010-09-19' })],
      [facts({ origin: 'tx', date: '2010-11-06' }), facts({ origin: 'wy', date: '2010-09-19' })],
    );
    expect(brief).toEqual([]);
  });

  it('流通渠道不当成厂牌，平台的中文厂牌列出但不勾选', () => {
    const labels = (label: string) => review([[]], [facts({ origin: 'wy', label })]).brief;
    expect(labels('東方同人音楽流通')).toEqual([]);
    expect(labels('索尼音乐')).toEqual([['label', '索尼音乐', null, false]]);
    expect(labels('Polydor')).toEqual([['label', 'Polydor', null, true]]);
  });

  it('流派沿用媒体库里的写法，不认识的中文曲风不建议', () => {
    const genre = (name: string, written: [string, string][] = []) =>
      review([[]], [facts({ origin: 'wy', genres: [name] })], [], written).brief[0]?.[1];
    expect(genre('电子')).toBe('Electronic');
    expect(genre('电子', [['electronic', 'electronic']])).toBe('electronic');
    expect(genre('某种曲风')).toBeUndefined();
  });

  it('只有一部分曲目写了、又与来源一致时，把已有的写法补给其余的', () => {
    const { proposals } = review([tags({ LABEL: 'Felt' }), []], [facts({ label: 'FELT' })]);
    expect(proposals).toMatchObject([{ field: 'label', text: 'Felt', now: null, on: true }]);
    expect(changesFor(tags({ LABEL: 'Felt' }), 0, proposals)).toEqual([]);
    expect(changesFor([], 1, proposals)).toEqual([{ name: 'LABEL', before: [], after: ['Felt'] }]);
  });

  it('改过的值不再写来源，改回原样时照写；清空后不写入', () => {
    const same = review([[]], [facts({ label: 'FELT' })], [['label', { text: 'FELT' }]]);
    expect(same.proposals).toMatchObject([{ origin: 'mb' }]);
    const edited = review([[]], [facts({ label: 'FELT' })], [['label', { text: 'x', on: true }]]);
    expect(edited.proposals).toMatchObject([{ text: 'x', origin: null, on: true }]);
    const cleared = review([[]], [facts({ label: 'FELT' })], [['label', { text: ' ', on: true }]]);
    expect(cleared.proposals).toMatchObject([{ on: false }]);
  });
});

describe('写进标签的改动', () => {
  it('沿用文件里已有的字段名，多个流派各成一个值，没勾选的不写', () => {
    const file = tags({ Publisher: 'Old', GENRE: 'Game' });
    const { proposals } = review(
      [file],
      [facts({ label: 'New', catalog: 'X-01' })],
      [
        ['label', { on: true }],
        ['catalog', { on: false }],
      ],
    );
    expect(changesFor(file, 0, proposals)).toEqual([
      { name: 'Publisher', before: ['Old'], after: ['New'] },
    ]);
    const genre = review(
      [file],
      [facts({ origin: 'wy', genres: ['电子'] })],
      [['genre', { text: 'Rock; Jazz', on: true }]],
    );
    expect(changesFor(file, 0, genre.proposals)).toEqual([
      { name: 'GENRE', before: ['Game'], after: ['Rock', 'Jazz'] },
    ]);
  });

  it('音轨号逐首不同，只在整张都没有时建议', () => {
    const source = facts({ trackNumbers: ['1', '2'] });
    const { proposals, brief } = review([[], []], [source]);
    expect(brief).toEqual([['trackNumber', '1–2', null, true]]);
    expect(changesFor([], 1, proposals)).toEqual([
      { name: 'TRACKNUMBER', before: [], after: ['2'] },
    ]);
    expect(review([tags({ TRACKNUMBER: '5' }), []], [source]).brief).toEqual([]);
  });
});

describe('文件夹名', () => {
  const read = (folder: string) => {
    const found = folderFacts(`E:\\Music\\${folder}\\01.flac`);
    return found && [found.catalog, found.date];
  };
  it('读出编号与完整的日期', () => {
    expect(read('(2011.10.16) [FELT-010] Icicle fall')).toEqual(['FELT-010', '2011-10-16']);
    expect(read('[ARCD-0018] Title\\Disc 1')).toEqual(['ARCD-0018', null]);
  });
  it('格式与碟号不当成编号，没有可用的内容答 null', () => {
    expect(read('Title [FLAC-24]')).toBeNull();
    expect(read('Title 2011')).toBeNull();
  });
});
