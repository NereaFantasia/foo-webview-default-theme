import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormatBadge } from '../../../src/track/FormatBadge.tsx';
import type { FormatReading } from '../../../src/track/trackFormat.ts';

const flac = { codec: 'flac', sampleRate: 96000, bitrate: 4608 };
const lossless = (bits: number): FormatReading => ({ lossless: true, bits });

function render(
  reading: FormatReading,
  track: { codec: string; sampleRate: number; bitrate: number } = flac,
  showDetail = true,
): string {
  return renderToStaticMarkup(
    <FormatBadge track={track} reading={reading} size="medium" showDetail={showDetail} />,
  );
}

describe('FormatBadge', () => {
  it('高解析度无损：编码与规格都在，并标出档位', () => {
    const html = render(lossless(24));
    expect(html).toContain('FLAC');
    expect(html.replace(/<[^>]+>/g, '')).toContain('24 bit / 96 kHz');
    expect(html).toContain('data-grade="flac24bit"');
  });

  it('收起规格的窄档：只留字标，仍标出高解析度', () => {
    const html = render(lossless(24), flac, false);
    expect(html).toContain('FLAC');
    expect(html).toContain('data-grade="flac24bit"');
    expect(html).not.toContain('96 kHz');
  });

  it('CD 规格的无损、320k 与更低的有损各归一档；格式还在取时不分档', () => {
    const cd = { codec: 'flac', sampleRate: 44100, bitrate: 900 };
    expect(render(lossless(16), cd)).toContain('data-grade="flac"');
    const mp3 = (bitrate: number) =>
      render({ lossless: false, bits: 16 }, { codec: 'mp3', sampleRate: 48000, bitrate });
    expect(mp3(320)).toContain('320 kbps');
    expect(mp3(320)).toContain('data-grade="320k"');
    expect(mp3(128)).toContain('data-grade="128k"');
    expect(render('pending', cd)).not.toContain('data-grade');
  });

  it('给了文字时只写这段文字，不写格式也不标高解析度', () => {
    const html = renderToStaticMarkup(
      <FormatBadge track={flac} reading={lossless(24)} size="small" label="补全" />,
    );
    expect(html).toContain('补全');
    expect(html).not.toContain('FLAC');
    expect(html).not.toContain('96 kHz');
    expect(html).not.toContain('data-grade');
  });

  it('不知道编码时不渲染', () => {
    expect(render(lossless(24), { ...flac, codec: ' ' })).toBe('');
  });
});
