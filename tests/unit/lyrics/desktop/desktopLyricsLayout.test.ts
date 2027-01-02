import { describe, expect, it } from 'vitest';
import {
  reshape,
  scaleSpec,
  TOOLBAR_HEIGHT,
  translationFontSizeOf,
  windowSpecOf,
  type LyricsTextSize,
} from '../../../../src/lyrics/desktop/desktopLyricsLayout.ts';

const TEXT: LyricsTextSize = {
  mode: 'single',
  fontSize: 36,
  translationFontSize: 18,
  showTranslation: true,
  showRomanization: false,
};

describe('windowSpecOf', () => {
  it('单句的高随字号与译文、音译的开关变，不能拖；多行给出可以拖的下限', () => {
    const height = (patch: Partial<LyricsTextSize>) => windowSpecOf({ ...TEXT, ...patch }).height;
    expect(height({ fontSize: 48 })).toBeGreaterThan(height({}));
    expect(height({ showTranslation: false })).toBeLessThan(height({}));
    expect(height({ showRomanization: true })).toBeGreaterThan(height({}));
    const single = windowSpecOf(TEXT);
    expect(single.minHeight).toBe(single.height);
    const multi = windowSpecOf({ ...TEXT, mode: 'multi' });
    expect(multi.minHeight).toBeLessThan(multi.height);
    expect(multi.minHeight).toBeGreaterThan(TOOLBAR_HEIGHT);
  });

  it('换算成物理像素时向上取整，文字不会少一行像素', () => {
    const spec = windowSpecOf(TEXT);
    const scaled = scaleSpec(spec, 1.25);
    expect(scaled.height).toBe(Math.ceil(spec.height * 1.25));
    expect(scaled.room).toBe(Math.ceil(spec.room * 1.25));
  });
});

it('译文随正文缩放，单句比多行小一档，再小也看得清', () => {
  expect(translationFontSizeOf(40, 'single')).toBe(20);
  expect(translationFontSizeOf(40, 'multi')).toBe(24);
  expect(translationFontSizeOf(14, 'single')).toBe(12);
});

it('换尺寸时歌词区的底边与中线不动，下面透明的一段不计入', () => {
  const box = { x: 100, y: 200, width: 800, height: 400 };
  const next = reshape(box, 4, 1000, 300, 48);
  expect(next.x + next.width / 2).toBe(box.x + box.width / 2);
  expect(next.y + next.height - 48).toBe(box.y + box.height - 4);
});
