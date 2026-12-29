import { describe, expect, it } from 'vitest';
import {
  readBiographyDetails,
  readBiographyFacts,
} from '../../../../../src/library/biography/details/biographyDetailsModel.ts';
import { readBiographyCacheEntry } from '../../../../../src/library/biography/biographyCacheFormat.ts';
import { lastfmArtistUrl } from '../../../../../src/library/biography/biographyModel.ts';
import { biographyDocument } from '../../../../fixtures/biographySamples.ts';

const NOW = 1_800_000_000_000;
const DETAILS = {
  source: 'lastfm',
  artist: 'Queen',
  language: 'zh',
  url: lastfmArtistUrl('Queen', 'zh'),
  fetchedAt: NOW - 100,
  expiresAt: NOW + 1000,
  tags: ['rock'],
  counters: [{ label: '听众', value: 1234567 }],
  similar: [{ artist: 'The Beatles', url: lastfmArtistUrl('The Beatles', 'zh') }],
};

describe('简介附加资料缓存', () => {
  it('身份、语言、来源和时间都必须吻合，正文旧缓存仍可读', () => {
    expect(readBiographyDetails(DETAILS, 'Queen', 'zh', NOW)).toEqual(DETAILS);
    for (const bad of [
      { ...DETAILS, artist: 'Other' },
      { ...DETAILS, language: 'en' },
      { ...DETAILS, url: 'https://evil.test' },
      { ...DETAILS, expiresAt: NOW - 1000 },
      { ...DETAILS, fetchedAt: NOW + 1 },
      { ...DETAILS, tags: null },
    ])
      expect(readBiographyDetails(bad, 'Queen', 'zh', NOW)).toBeUndefined();
    const entry = {
      source: 'lastfm',
      sourceId: 'Queen',
      artist: 'Queen',
      language: 'zh',
      fetchedAt: NOW - 100,
      expiresAt: NOW + 1000,
      document: biographyDocument(),
    };
    expect(readBiographyCacheEntry(entry, NOW)).toEqual(entry);
    expect(readBiographyCacheEntry({ ...entry, details: DETAILS }, NOW)?.details).toEqual(DETAILS);
    expect(
      readBiographyCacheEntry(
        { ...entry, details: { ...DETAILS, url: 'javascript:alert(1)' } },
        NOW,
      )?.document,
    ).toEqual(entry.document);
  });

  it('不可信条目按字段丢弃，危险相似链接和非整数计数不进入显示', () => {
    expect(
      readBiographyDetails(
        {
          ...DETAILS,
          tags: ['rock', 'rock', 1, '', 'x'.repeat(81)],
          counters: [
            { label: 'Count', value: -1 },
            { label: 'Count', value: 1.2 },
          ],
          similar: [
            { artist: 'Other', url: 'javascript:alert(1)' },
            { artist: 'Queen', url: DETAILS.url },
          ],
        },
        'Queen',
        'zh',
        NOW,
      ),
    ).toMatchObject({ tags: ['rock'], counters: [], similar: [] });
    expect(
      readBiographyFacts([
        { label: '成立', value: '1970' },
        { label: 'x', value: '<p>纯文本</p>' },
        { label: '', value: 'x' },
        { label: 'x', value: '\u0000' },
        { label: 'x', value: 'x'.repeat(513) },
      ]),
    ).toEqual([
      { label: '成立', value: '1970' },
      { label: 'x', value: '<p>纯文本</p>' },
    ]);
  });

  it('Apple 来源的附加资料只接受合法 Apple 艺人页链接的相似艺人，过滤自身与非 Apple 链接；头像只收 Apple 的图', () => {
    const appleDetails = {
      source: 'apple',
      artist: '周杰伦',
      language: 'zh',
      url: 'https://music.apple.com/cn/artist/jay-chou/300117743',
      fetchedAt: NOW - 100,
      expiresAt: NOW + 1000,
      tags: ['国语流行'],
      counters: [{ label: '听众', value: 100 }],
      similar: [
        {
          artist: '林俊杰',
          url: 'https://music.apple.com/hk/artist/jj-lin/216635866?l=zh',
          image: 'https://is1-ssl.mzstatic.com/image/thumb/a/JJ.jpg/300x300bb.jpg',
        },
        {
          artist: '陶喆',
          url: 'https://music.apple.com/hk/artist/david-tao/1',
          image: 'https://evil.example/a.jpg/300x300bb.jpg',
        },
        { artist: '周杰伦', url: 'https://music.apple.com/hk/artist/jay-chou/300117743' },
        { artist: '王力宏', url: lastfmArtistUrl('王力宏', 'zh') },
        { artist: '陈奕迅', url: 'javascript:alert(1)' },
      ],
    };
    expect(
      readBiographyDetails(appleDetails, '周杰伦', 'zh', NOW, { source: 'apple', id: '300117743' }),
    ).toMatchObject({
      counters: [],
      similar: [
        {
          artist: '林俊杰',
          url: 'https://music.apple.com/hk/artist/jj-lin/216635866',
          image: 'https://is1-ssl.mzstatic.com/image/thumb/a/JJ.jpg/600x600cc.jpg',
        },
        { artist: '陶喆', url: 'https://music.apple.com/hk/artist/david-tao/1' },
      ],
    });
  });
});
