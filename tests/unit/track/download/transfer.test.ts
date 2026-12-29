import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sizeText, speedMeter, speedText } from '../../../../src/track/download/transfer.ts';

const MB = 1024 ** 2;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('下载的大小与速率', () => {
  it('速率只按最近几秒算：停住后归零，不被早先的快速下载拉高', () => {
    const meter = speedMeter();
    expect(meter(1000)).toBeNull();
    vi.advanceTimersByTime(500);
    expect(meter(2000)).toBe(2000);
    let speed: number | null = null;
    for (let i = 0; i < 12; i += 1) {
      vi.advanceTimersByTime(500);
      speed = meter(2000);
    }
    expect(speed).toBe(0);
  });

  it('大小与速率按同一个单位设置写；自动时各按数值大小选', () => {
    expect(sizeText('en', 'auto', 141 * MB)).toBe('141.0 MB');
    expect(sizeText('en', 'auto', 1536 * MB)).toBe('1.5 GB');
    expect(sizeText('en', 'kb', 2 * MB)).toBe('2,048 KB');
    expect(sizeText('en', 'mbit', 1_250_000)).toBe('10.0 Mb');
    expect(speedText('en', 'auto', 512 * 1024)).toBe('512 KB/s');
    expect(speedText('en', 'auto', 3 * MB)).toBe('3.0 MB/s');
    expect(speedText('en', 'kb', 3 * MB)).toBe('3,072 KB/s');
    expect(speedText('en', 'mbit', 1_250_000)).toBe('10.0 Mbps');
  });
});
