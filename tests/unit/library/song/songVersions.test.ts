import type { LibraryTrack } from 'foo-webview-sdk';
import { describe, expect, test } from 'vitest';
import { findSongVersions, songStem } from '../../../../src/library/song/songVersions.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const song = (title: string, album: string, artists = ['The Quiet Coast']) =>
  ({
    ...makeTrack({
      title,
      album,
      artists,
      artist: artists.join(', '),
      path: `file://E:/${album}/${title}.flac`,
    }),
    index: 0,
  }) satisfies LibraryTrack;

describe('其他版本', () => {
  test.each([
    ['Low Tide (Live at Northpier)', 'Low Tide'],
    ['Low Tide [2011 Remaster]', 'Low Tide'],
    ['Low Tide - Live', 'Low Tide'],
    ['晴天（现场版）', '晴天'],
    ["(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction"],
    ['Self-Titled', 'Self-Titled'],
  ])('%s 去掉版本说明是 %s', (title, stem) => {
    expect(songStem(title)).toBe(stem);
  });

  test('列出同一艺人名下的现场与别的专辑里的同名曲，不含自己与只是包含曲名的', async () => {
    const host = installFakeHost();
    const own = song('Low Tide', 'Harbor Lights');
    const live = song('LOW TIDE (Live)', 'Live at Northpier');
    const again = song('Low Tide', 'Best Of');
    host.answer('library.query', {
      success: true,
      total: 4,
      tracks: [live, own, song('Low Tide Blues', 'Other'), again],
    });
    expect(await findSongVersions(host.fb, own)).toEqual([live, again]);
    expect(host.callsTo('library.query')).toMatchObject([
      { query: 'artist IS "The Quiet Coast" AND title HAS "Low Tide"' },
    ]);
  });

  test('没有署名、通用曲名与带引号的不查；查询失败答空', async () => {
    const host = installFakeHost();
    for (const track of [
      song('Low Tide', 'A', []),
      song('Intro', 'A'),
      song('"Heroes"', 'A'),
      song('', 'A'),
    ])
      expect(await findSongVersions(host.fb, track)).toEqual([]);
    expect(host.callsTo('library.query')).toEqual([]);
    host.answer('library.query', hostFailure('OPERATION_FAILED'));
    expect(await findSongVersions(host.fb, song('Low Tide', 'A'))).toEqual([]);
  });
});
