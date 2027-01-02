import { describe, expect, it } from 'vitest';
import { withBeats } from '../../../../src/playback/song-transition/appleBeats.ts';
import { arrange } from '../../../../src/playback/song-transition/autoMix.ts';
import { appleTrack } from '../../../fixtures/appleAnalysis.ts';

const A = { seconds: 200, bpm: 100, genre: 14 };
const B = { seconds: 180, bpm: 104, genre: 14 };

/** Apple 的答复里去掉几项，其余不变 */
function without(shape: typeof A, ...names: readonly string[]) {
  const track = appleTrack(shape);
  const audio = structuredClone(track.audio) as { data: { attributes: Record<string, unknown> }[] };
  for (const name of names) delete audio.data[0]?.attributes[name];
  return { ...track, audio };
}

describe('withBeats', () => {
  it('没有拍点的歌用段落分析里的网格补上，照样能对拍', () => {
    const bare = without(A, 'beats', 'bpm');
    const to = { ...appleTrack(B), offset: 0 };
    const arranged = (audio: unknown) => arrange({ ...bare, audio, offset: 0 }, to, 120, A.seconds);
    expect(arranged(bare.audio)).toBeNull();
    expect(arranged(withBeats(bare.audio, bare.flex))).toEqual(arranged(appleTrack(A).audio));
  });

  it('只缺速度的按拍点算出；齐全的与补不出的原样交回', () => {
    const slow = without(A, 'bpm');
    expect(withBeats(slow.audio, null)).toMatchObject({
      data: [{ attributes: { bpm: { main: 100, beginning: 100, ending: 100 } } }],
    });
    const { audio, flex } = appleTrack(A);
    expect(withBeats(audio, flex)).toBe(audio);
    const bare = without(A, 'beats', 'bpm');
    expect(withBeats(bare.audio, null)).toBe(bare.audio);
    expect(withBeats(null, flex)).toBeNull();
  });
});
