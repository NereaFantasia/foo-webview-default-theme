import { expect, it } from 'vitest';
import { createAppleTracks } from '../../../../src/playback/song-transition/appleTracks.ts';
import { arrange } from '../../../../src/playback/song-transition/autoMix.ts';
import type { MusicClient } from '../../../../src/playback/musicClient.ts';
import type { MusicRef } from '../../../../src/server/musicObjects.ts';
import { appleTrack, soundLike } from '../../../fixtures/appleAnalysis.ts';

const SONG = { seconds: 200, bpm: 120, genre: 17 };
const TRACK = { handle: 'A', path: 'file://E:/A.flac', title: 'A', artist: 'X', duration: 200 };
const excerpt = { samples: soundLike(SONG, 8000, 0, 60), start: 0 };

/** `answers` 依次是每次查询的答复，`null` 表示请求失败 */
function setup(answers: readonly unknown[], installed = true, from: MusicRef | null = null) {
  const asked: object[] = [];
  const apple: MusicClient['apple'] = async (_, input, read) => {
    const answer = answers[asked.push(input) - 1];
    const value = answer === null ? null : read(answer);
    if (value === null) throw new Error('没有答复');
    return value;
  };
  return {
    tracks: createAppleTracks(
      { apple },
      () => installed,
      async () => from,
    ),
    asked,
  };
}

it('取到同一首的分析并与本地文件对齐，同一首不重复查询', async () => {
  const { tracks, asked } = setup([{ match: appleTrack(SONG) }]);
  expect((await tracks.read(TRACK, excerpt))?.offset).toBeCloseTo(0, 2);
  expect(await tracks.read(TRACK, excerpt)).not.toBeNull();
  expect(asked).toEqual([{ title: 'A', artist: 'X', durationMs: 200_000 }]);
});

it('目录里没有这一首时记住，请求失败时下次再查', async () => {
  const missing = setup([{ match: null }, { match: appleTrack(SONG) }]);
  expect(await missing.tracks.read(TRACK, excerpt)).toBeNull();
  expect(await missing.tracks.read(TRACK, excerpt)).toBeNull();
  expect(missing.asked).toHaveLength(1);

  const failing = setup([null, { match: appleTrack(SONG) }]);
  expect(await failing.tracks.read(TRACK, excerpt)).toBeNull();
  expect(await failing.tracks.read(TRACK, excerpt)).not.toBeNull();
});

it('在线播放与下载来的 Apple 曲目按 ID 取，别的平台的按曲名找', async () => {
  const match = { match: appleTrack(SONG) };
  const path = 'http://127.0.0.1:5000/music/stream/am/42.m4a?q=flac';
  const streamed = setup([match]);
  expect(await streamed.tracks.read({ ...TRACK, path }, excerpt)).not.toBeNull();
  expect(streamed.asked).toEqual([expect.objectContaining({ id: '42' })]);

  const downloaded = setup([match], true, { platform: 'am', id: '43' });
  await downloaded.tracks.read(TRACK, excerpt);
  expect(downloaded.asked).toEqual([expect.objectContaining({ id: '43' })]);

  const elsewhere = setup([match], true, { platform: 'wy', id: '44' });
  await elsewhere.tracks.read(TRACK, excerpt);
  expect(elsewhere.asked).toEqual([{ title: 'A', artist: 'X', durationMs: 200_000 }]);
});

it('没装 Apple Music 模块时不把曲名发出去', async () => {
  const { tracks, asked } = setup([{ match: appleTrack(SONG) }], false);
  expect(await tracks.read(TRACK, excerpt)).toBeNull();
  expect(asked).toHaveLength(0);
});

it('国语流行附带的「中国音乐」标签不妨碍对拍，中国古典一类的照旧不叠', async () => {
  const shape = { seconds: 200, bpm: 100, genre: 14 };
  const next = { ...appleTrack({ seconds: 180, bpm: 104, genre: 14 }), offset: 0 };
  const sound = { samples: soundLike(shape, 8000, 0, 60), start: 0 };
  /** 国语流行，另带 `more` 里的几种曲风，各写编号与父级 */
  const tagged = (...more: readonly (readonly [id: string, parentId?: string])[]) => {
    const genres = [['1253', '14'], ['34'], ['14', '34'], ...more];
    const data = genres.map(([id, parentId]) => ({ id, type: 'genres', attributes: { parentId } }));
    return { ...appleTrack(shape), song: { relationships: { 'raw-genres': { data } } } };
  };
  const arranged = async (match: ReturnType<typeof tagged>) => {
    const track = await setup([{ match }]).tracks.read(TRACK, sound);
    return track && arrange(track, next, 120, shape.seconds);
  };
  const plain = await arranged(tagged());
  expect(plain).not.toBeNull();
  expect(await arranged(tagged(['1232', '34']))).toEqual(plain);
  expect(await arranged(tagged(['1232', '34'], ['1233', '1232']))).toBeNull();
});
