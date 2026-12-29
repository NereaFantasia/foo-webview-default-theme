import { describe, expect, it } from 'vitest';
import { hasJocMarker } from '../../../src/track/jocMarker.ts';

const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex.replaceAll(' ', ''), 'hex'));

/** E-AC3 帧的开头 24 字节，取自编码器的实际输出 */
const FRAMES = {
  joc: '0b77037f3f87c41011000082108421082108420c087c0036',
  /** 带混音与节目信息元数据 */
  jocWithMetadata: '0b7704ff3f84e03e49008c20808800d00000000800000011',
  plain: '0b77037f3f87c000208421084208421083021f000dadcdc2',
};

describe('hasJocMarker', () => {
  it('MP4 的 dec3 盒按扩展标记区分全景声与普通 E-AC-3', () => {
    expect(hasJocMarker(bytes('0000000f 64656333 0e00 200f00 0110'))).toBe(true);
    expect(hasJocMarker(bytes('0000000d 64656333 0e00 200f00'))).toBe(false);
    // 带一个从属子流，标记顺延一个字节
    expect(hasJocMarker(bytes('00000010 64656333 1800 200f0201 0110'))).toBe(true);
    expect(hasJocMarker(bytes('0000000e 64656333 1800 200f0201'))).toBe(false);
  });

  it('盒子被截断时不下结论', () => {
    expect(hasJocMarker(bytes('0000000f 64656333 0e00 200f00'))).toBe(false);
  });

  it('没有 dec3 盒时按帧头判断，封装格式不限', () => {
    for (const frame of [FRAMES.joc, FRAMES.jocWithMetadata])
      expect(hasJocMarker(bytes(`1a45dfa3 ${frame} a3 ${frame}`))).toBe(true);
    expect(hasJocMarker(bytes(FRAMES.plain.repeat(3)))).toBe(false);
  });

  it('只凑出一帧时不算，免得把视频数据里的巧合当成标记', () => {
    expect(hasJocMarker(bytes(FRAMES.joc))).toBe(false);
  });
});
