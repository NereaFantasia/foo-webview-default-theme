import type { AppleTrack } from 'am-automix';

/** 2 秒起伏一次的响度，LUFS。每 0.5 秒一个值 */
const loudness = (i: number) => -12 + 4 * Math.sin(i * 1.7) + 3 * Math.sin(i * 0.31);

interface Shape {
  readonly seconds: number;
  readonly bpm: number;
  /** Apple 的曲风编号：14 流行，17 舞曲，21 摇滚 */
  readonly genre: number;
}

/** 一首从头到尾速度不变、每 8 小节一段的歌，形状同 Apple 的答复 */
export function appleTrack({ seconds, bpm, genre }: Shape): AppleTrack {
  const beats = Array.from({ length: Math.floor((seconds * bpm) / 60) }, (_, i) => (i * 60) / bpm);
  const milliseconds = (times: readonly number[]) => times.map((at) => Math.round(at * 1000));
  const steady = <T>(value: T) => ({ main: value, beginning: value, ending: value });
  const attributes = {
    bpm: { ...steady(bpm), percentDeviation: 0 },
    beats: {
      beatsInMilliseconds: milliseconds(beats),
      barsInMilliseconds: milliseconds(beats.filter((_, i) => i % 4 === 0)),
    },
    key: steady({ tonic: 'C', mode: 'major' }),
    loudnessCurve: { value: Array.from({ length: seconds * 2 }, (_, i) => loudness(i)) },
  };
  return {
    durationMs: seconds * 1000,
    audio: { data: [{ attributes }] },
    flex: {
      data: [
        {
          type: 'flexml-analysis',
          attributes: {
            videoEvents: {
              timeInSeconds: beats,
              score: beats.map((_, i) => (i % 32 === 0 ? 880 : i % 4 === 0 ? 450 : 225)),
            },
          },
        },
      ],
    },
    song: {
      relationships: {
        'raw-genres': {
          data: [
            { id: String(genre), type: 'genres', attributes: { parentId: '34' } },
            { id: '34', type: 'genres', attributes: {} },
          ],
        },
      },
    },
  };
}

/** 与 `appleTrack` 的响度一致的声音：每拍一声鼓，底下是起伏的持续音。`late` 是比 Apple 的版本晚多少秒 */
export function soundLike(
  { seconds, bpm }: Shape,
  rate: number,
  start: number,
  length: number,
  late = 0,
): Float32Array<ArrayBuffer> {
  const beat = 60 / bpm;
  return Float32Array.from({ length: Math.round(length * rate) }, (_, i) => {
    const at = start + i / rate - late;
    if (at < 0 || at >= seconds) return 0;
    const level = 10 ** (loudness((at - 0.5) * 2) / 20);
    const drum = Math.exp(-(at % beat) * 60);
    return (
      level * (Math.sin(at * 2 * Math.PI * 220) + 1.5 * drum * Math.sin(at * 2 * Math.PI * 90))
    );
  });
}
