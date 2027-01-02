import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DESKTOP_LYRICS_BACKGROUNDS,
  DESKTOP_LYRICS_PALETTES,
  type DesktopLyricsBackground,
  type DesktopLyricsMode,
  type DesktopLyricsPalette,
} from '../../../../src/lyrics/desktop/desktopLyricsPrefs.ts';
import { DesktopLyricsThumb } from '../../../../src/settings/thumbnails/DesktopLyricsThumb.tsx';

const markup = (
  background: DesktopLyricsBackground,
  palette: DesktopLyricsPalette,
  mode: DesktopLyricsMode = 'single',
) =>
  renderToStaticMarkup(
    <DesktopLyricsThumb mode={mode} background={background} palette={palette} />,
  );

describe('DesktopLyricsThumb', () => {
  it('背景两张、配色三张各画各的，标记里带各自的取值', () => {
    const backgrounds = DESKTOP_LYRICS_BACKGROUNDS.map((value) => markup(value, 'white'));
    const palettes = DESKTOP_LYRICS_PALETTES.map((value) => markup('plate', value));
    expect(new Set(backgrounds).size).toBe(2);
    expect(new Set(palettes).size).toBe(3);
    DESKTOP_LYRICS_BACKGROUNDS.forEach((value, index) =>
      expect(backgrounds[index]).toContain(`data-background="${value}"`),
    );
    DESKTOP_LYRICS_PALETTES.forEach((value, index) =>
      expect(palettes[index]).toContain(`data-palette="${value}"`),
    );
  });

  it('只有自定义带取色点；白取静态反白，不写行内色，跟随与自定义才给已唱部分行内色', () => {
    expect(/class="[^"]*_dot_/.test(markup('plate', 'custom'))).toBe(true);
    for (const palette of ['white', 'follow'] as const)
      expect(/class="[^"]*_dot_/.test(markup('plate', palette)), palette).toBe(false);
    const sung = /style="color:[^"]*">Keep a lantern/;
    expect(markup('plate', 'white')).not.toMatch(sung);
    expect(markup('plate', 'follow')).toMatch(sung);
    expect(markup('plate', 'custom')).toMatch(sung);
  });

  it('单句只有当前一句与译文，多行上下另有一行', () => {
    const rest = (mode: DesktopLyricsMode) =>
      markup('plate', 'white', mode).match(/class="[^"]*_rest_/g)?.length ?? 0;
    expect(rest('single')).toBe(0);
    expect(rest('multi')).toBe(2);
    expect(markup('plate', 'white')).toMatch(/_sub_[^"]*">[^<]+<\/span>/);
  });
});
