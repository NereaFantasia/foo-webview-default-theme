import { describe, expect, it } from 'vitest';
import { sameSong } from '../../../src/track/sameRecording.ts';
import { trackRow } from '../../fixtures/libraryRows.ts';
import { musicTrack } from '../../fixtures/music.ts';

describe('媒体库曲目与在线曲目是同一首', () => {
  const mine = trackRow('Modal Soul', 'Feather', {
    artist: 'Nujabes feat. Cise Starr',
    duration: 175,
  });
  const theirs = (patch: Parameters<typeof musicTrack>[1]) =>
    musicTrack('1', { title: 'feather', durationMs: 176_500, ...patch });

  it('曲名相同、艺人对上一位、时长差不到 2 秒算同一首', () => {
    expect(sameSong(mine, theirs({}))).toBe(true);
    expect(sameSong(mine, theirs({ artists: [{ ref: null, name: 'Cise Starr' }] }))).toBe(true);
  });

  it('曲名、艺人或时长有一项对不上就不算', () => {
    expect(sameSong(mine, theirs({ title: 'Feather (Remix)' }))).toBe(false);
    expect(sameSong(mine, theirs({ artists: [{ ref: null, name: 'Other' }] }))).toBe(false);
    expect(sameSong(mine, theirs({ durationMs: 177_000 }))).toBe(false);
    expect(sameSong(mine, theirs({ durationMs: null }))).toBe(false);
  });
});
