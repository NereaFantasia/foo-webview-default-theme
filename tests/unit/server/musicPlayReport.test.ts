import { describe, expect, it } from 'vitest';
import { readMusicPlayReport } from '../../../src/server/musicPlayReport.ts';

const PLAY = {
  ref: { platform: 'wy', id: '1' },
  startedAt: 1_798_000_000_000,
  listenedMs: 61_000,
  durationMs: 0,
};

describe('播放上报的请求体', () => {
  it('读出一次播放，起播来源可以省略', () => {
    const played = { ...PLAY, origin: { kind: 'album', id: '9' } };
    expect(readMusicPlayReport(PLAY)).toEqual(PLAY);
    expect(readMusicPlayReport(played)).toEqual(played);
  });

  it('缺项、越界、来源无效或有多余的键时答 null', () => {
    for (const patch of [
      { ref: { platform: 'zz', id: '1' } },
      { startedAt: 0 },
      { listenedMs: 0 },
      { listenedMs: 1.5 },
      { durationMs: -1 },
      { origin: { kind: 'artist', id: '9' } },
      { origin: { kind: 'album', id: '' } },
      { extra: 1 },
    ])
      expect(readMusicPlayReport({ ...PLAY, ...patch })).toBeNull();
    expect(readMusicPlayReport(null)).toBeNull();
  });
});
