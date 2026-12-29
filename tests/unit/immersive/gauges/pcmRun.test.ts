import { beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import { entries, resetEventLog } from '../../../../src/diagnostics/eventLog.ts';
import { measureTrack } from '../../../../src/immersive/gauges/trackDynamics.ts';
import { measureSpectrogram } from '../../../../src/immersive/gauges/spectrogram.ts';
import type { PlanesSource } from '../../../../src/immersive/gauges/pcmRun.ts';
import type { Spectrogram } from '../../../../src/track/info/spectrogram.ts';

const RATE = 8000;
const TRACK = { path: 'x', handle: 'x', duration: 65, sampleRate: RATE, channels: 2 };
const now = () => Promise.resolve();

beforeEach(resetEventLog);

/** 音量随时间变化的正弦，归还之后平面清零，相当于共享缓冲已被宿主收回 */
function tones() {
  let released = 0;
  const source: PlanesSource = async (_track, { start, end }) => {
    const frames = Math.round((end - start) * RATE);
    const planes = [440, 660].map((hertz) =>
      Float32Array.from({ length: frames }, (_, index) => {
        const at = start + index / RATE;
        return (0.1 + at / 100) * Math.sin(2 * Math.PI * hertz * at);
      }),
    );
    return {
      sampleRate: RATE,
      frames,
      planes,
      release() {
        released += 1;
        for (const plane of planes) plane.fill(0);
      },
    };
  };
  return { source, released: () => released };
}

/** 装上在当前线程里跑 `pcmWorker.ts` 的 `Worker`。`broken` 时每条请求都报错 */
async function installWorker({ broken = false } = {}) {
  let handle: ((event: { data: unknown }) => void) | undefined;
  let deliver: ((data: unknown) => void) | undefined;
  const state = { opened: 0, terminated: 0 };
  vi.stubGlobal('addEventListener', (_type: string, listener: typeof handle) => {
    handle = listener;
  });
  vi.stubGlobal('postMessage', (data: unknown) => {
    const reply = deliver;
    queueMicrotask(() => reply?.(data));
  });
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: unknown }) => void;
      onerror?: (event: { preventDefault(): void }) => void;
      constructor() {
        state.opened += 1;
      }
      postMessage(data: object, transfer: ArrayBuffer[] = []) {
        if (broken) {
          queueMicrotask(() => this.onerror?.({ preventDefault() {} }));
          return;
        }
        deliver = (reply) => this.onmessage?.({ data: reply });
        handle?.({ data: structuredClone(data, { transfer }) });
      }
      terminate() {
        state.terminated += 1;
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  await import('../../../../src/immersive/gauges/pcmWorker.ts');
  return state;
}

async function measureBoth() {
  const { signal } = new AbortController();
  const dynamics = tones();
  const reading = await measureTrack(TRACK, dynamics.source, signal, () => true, now);
  const reports: Spectrogram[] = [];
  const picture = tones();
  const report = (data: Spectrogram) => reports.push(data);
  const complete = await measureSpectrogram(TRACK, picture.source, signal, report, now);
  const last = reports.at(-1);
  // 逐项比 65 万个电平很慢，换成一个串
  const levels = Buffer.from(last?.levels ?? []).toString('base64');
  return { reading, complete, last: { ...last, levels }, released: dynamics.released() };
}

/** 没有 `Worker` 时在页面上算出的结果 */
const local = measureBoth();

describe('整首在 Worker 里算', () => {
  beforeAll(() => local);

  test('读数与声谱图同页面上算的一致，每段归还一次，算完终止 Worker', async () => {
    const state = await installWorker();
    const remote = await measureBoth();
    expect(remote.reading?.integrated).not.toBeNull();
    expect(remote).toStrictEqual(await local);
    expect(remote.released).toBe(3);
    expect(remote.last.filled).toBe(remote.last.columns);
    expect(state).toEqual({ opened: 2, terminated: 2 });
  });

  test('Worker 出错时改在页面上从头算，结果不变并记日志', async () => {
    const state = await installWorker({ broken: true });
    const remote = await measureBoth();
    expect(remote.reading).toEqual((await local).reading);
    expect(remote.last).toStrictEqual((await local).last);
    expect(state).toEqual({ opened: 2, terminated: 2 });
    expect(entries().map(({ event }) => event)).toContain('analysis.pcmWorker');
  });

  test('等 Worker 答复时中止：立即停下、终止 Worker，不改到页面上算', async () => {
    const state = await installWorker();
    const controller = new AbortController();
    const { source, released } = tones();
    let asked = 0;
    const counted: PlanesSource = (...args) => {
      asked += 1;
      return source(...args);
    };
    vi.stubGlobal('postMessage', () => controller.abort());
    const reading = await measureTrack(TRACK, counted, controller.signal, () => true, now);
    expect(reading).toBeNull();
    expect({ asked, released: released(), ...state }).toEqual({
      asked: 1,
      released: 1,
      opened: 1,
      terminated: 1,
    });
  });
});
