import { describe, expect, it } from 'vitest';
import { formatOffset, stepOffset } from '../../../src/lyrics/lyricsOffset.ts';

describe('时间校正步进', () => {
  it('反复加 0.1 秒不留浮点尾巴', () => {
    let offset = 0;
    for (let i = 0; i < 3; i += 1) offset = stepOffset(offset, 0.1);
    expect(offset).toBe(0.3);
    expect(stepOffset(0.3, -0.5)).toBe(-0.2);
  });

  it('夹在 ±600 秒之间', () => {
    expect(stepOffset(599.9, 0.5)).toBe(600);
    expect(stepOffset(-599.9, -0.5)).toBe(-600);
  });

  it('设置页里写过的百分位取整到 0.1', () => {
    expect(stepOffset(0.25, 0.1)).toBe(0.4);
  });

  it('写法：正数带加号，负数用减号，零不带符号', () => {
    expect(formatOffset(0.3)).toBe('+0.3 s');
    expect(formatOffset(-1.5)).toBe('−1.5 s');
    expect(formatOffset(0)).toBe('0 s');
    expect(formatOffset(0.25)).toBe('+0.25 s');
  });
});
