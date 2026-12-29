import { expect, it } from 'vitest';
import {
  readMusicAbout,
  readMusicFacts,
  readSavedTrackDetails,
  slimSavedTrackDetails,
} from '../../../src/server/musicFacts.ts';

it('曲目介绍里读不出的分析、规格与发行信息只缺那一项', () => {
  const about = readMusicAbout({
    genres: ['流行'],
    editions: ['Dolby Atmos', 7],
    analysis: {
      key: { tonic: 'H', mode: 'major' },
      loudness: 'loud',
      loudnessRange: 3,
      traits: { energy: 2, valence: 0.5 },
      vocals: [
        { start: 3, end: 1, level: 1 },
        { start: 1, end: 3, level: 0.4 },
      ],
    },
    release: { label: 'JVR', isrc: '', albumArtists: ['周杰伦', '', 3] },
    specs: { flac: { sampleRate: 44_100, bitDepth: 16, kbps: 945 }, flac24bit: { sampleRate: 0 } },
  });
  expect(about).toMatchObject({
    genres: ['流行'],
    editions: ['Dolby Atmos'],
    analysis: {
      key: null,
      loudness: null,
      loudnessRange: 3,
      traits: { valence: 0.5 },
      vocals: [{ start: 1, end: 3, level: 0.4 }],
    },
    release: { label: 'JVR', isrc: null, upc: null, copyright: null, albumArtists: ['周杰伦'] },
    specs: { flac: { sampleRate: 44_100, bitDepth: 16, kbps: 945 } },
  });
  expect(about?.analysis?.traits).not.toHaveProperty('energy');
  expect(about?.specs).not.toHaveProperty('flac24bit');
});

it('规格分得清平台不报与没取到；热度分得清平台没有与没取到', () => {
  expect(readMusicAbout({})).not.toHaveProperty('specs');
  expect(readMusicAbout({ specs: null })?.specs).toBeNull();
  expect(readMusicFacts({ staff: [] })).toEqual({ staff: [] });
  expect(readMusicFacts({ likes: null, staff: null })).toEqual({ likes: null, staff: null });
  expect(readMusicFacts({ likes: 'x', staff: [] })).toBeNull();
});

it('已下载曲目附带资料只留单曲分析、发行与制作名单，剥离在线推荐、流规格与互动数', () => {
  const about = readMusicAbout({
    genres: ['摇滚'],
    bpm: 147,
    locale: 'en',
    editions: ['Apple Digital Master'],
    analysis: {
      key: { tonic: 'B', mode: 'minor' },
      endKey: { tonic: 'D', mode: 'major' },
      loudness: -11.2,
      loudnessRange: 6.4,
      truePeak: -0.3,
      traits: { energy: 0.72 },
      vocals: [{ start: 10, end: 25, level: 0.8 }],
      beats: { times: [0.5, 1.0, 1.5], bars: [0.5] },
    },
    release: { label: 'Rhino', isrc: 'USEE11300195', upc: '603497923175', copyright: '℗ 1976' },
    specs: { flac24bit: { sampleRate: 192_000, bitDepth: 24, kbps: 5230 } },
  });
  const facts = readMusicFacts({
    likes: 999,
    comments: 88,
    staff: [
      { ref: { platform: 'am', id: '1' }, name: 'Don Henley', roles: ['主唱'], group: '演唱' },
    ],
  });
  const slim = slimSavedTrackDetails({ about, facts });
  expect(slim).toMatchObject({
    about: {
      bpm: 147,
      locale: 'en',
      editions: ['Apple Digital Master'],
      similar: [],
      playlists: [],
      analysis: {
        key: { tonic: 'B', mode: 'minor' },
        beats: { times: [0.5, 1.0, 1.5], bars: [0.5] },
      },
    },
    facts: {
      staff: [{ name: 'Don Henley', roles: ['主唱'], group: '演唱' }],
    },
  });
  expect(slim?.about).not.toHaveProperty('specs');
  expect(slim?.facts).not.toHaveProperty('likes');
  expect(readSavedTrackDetails(slim)).toEqual(slim);
  expect(readSavedTrackDetails({ about: null, facts: null })).toBeNull();
  expect(slimSavedTrackDetails({ about: readMusicAbout({}), facts: { staff: [] } })).toBeNull();
});
