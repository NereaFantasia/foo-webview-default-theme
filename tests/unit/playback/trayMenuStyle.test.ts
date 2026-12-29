import { describe, expect, it } from 'vitest';
import { trayMenuCss, type TrayMenuLook } from '../../../src/playback/trayMenuStyle.ts';
import { MENU_TINT_PERCENT } from '../../../src/theme/capsuleMaterial.ts';
import { playButtonColors } from '../../../src/theme/playButtonColors.ts';
import { darkTheme, lightTheme } from '../../../src/theme/themes.ts';

const ACCENT = { hue: 200, chroma: 40, tone: 50, argb: 0xff00_7f8f | 0 };
const PLAY = playButtonColors(ACCENT, 'light', 'soft');
const css = (look: Partial<TrayMenuLook> = {}) =>
  trayMenuCss({
    theme: look.dark ? darkTheme : lightTheme,
    background: (look.dark ? darkTheme : lightTheme).colorNeutralBackground1,
    dark: false,
    acrylic: true,
    reducedMotion: false,
    font: 'sans-serif',
    play: PLAY,
    ...look,
  });

/** 取一条规则的声明块：选择器原样给、独占行首，只认第一处 */
function block(text: string, selector: string): string {
  const start = text.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`样式里没有 ${selector}`);
  return text.slice(start, text.indexOf('}', start));
}

const numberIn = (text: string, pattern: RegExp) => Number(pattern.exec(text)?.[1]);

describe('trayMenuCss', () => {
  it('主题的动效减弱时，菜单的动画不看系统设置也停下', () => {
    expect(css()).toContain('@media (prefers-reduced-motion: reduce) {\n  #menu.in');
    expect(css({ reducedMotion: true })).toContain('@media all {\n  #menu.in');
  });

  it.each([true, false])(
    '封面底与菜单底叠起来，从上到下都与主窗口的菜单一样透（深色 %s）',
    (dark) => {
      const text = css({ dark });
      const cover = block(text, '.fb-np-cover[style]::before');
      const peak = numberIn(cover, /opacity: ([\d.]+)/);
      const bleed = numberIn(cover, /inset: -(\d+)px/);
      const [from = 0, to = 0] = [...cover.matchAll(/ (\d+)px(?=[,)])/g)]
        .slice(-2)
        .map((match) => Number(match[1]) - bleed);
      const own = block(text, '#menu:has(.fb-np-cover[style])');
      const stops = [...own.matchAll(/ ([\d.]+)%, transparent\) ([\d.]+)px/g)];
      expect(stops.length).toBeGreaterThan(2);
      for (const [, percent, top] of stops) {
        const over = peak * Math.min(1, Math.max(0, (to - Number(top)) / (to - from)));
        const total = 1 - (1 - over) * (1 - Number(percent) / 100);
        expect(total * 100).toBeCloseTo(MENU_TINT_PERCENT, 1);
      }
    },
  );

  it('没有系统亚克力时菜单是不透明的，自己画描边', () => {
    const menu = block(css({ acrylic: false }), '.fb-menu');
    expect(menu).toContain(`${lightTheme.colorNeutralBackground1} 100%`);
    expect(menu).toContain('box-shadow: inset 0 0 0 1px');
    expect(block(css(), '.fb-menu')).not.toContain('box-shadow');
  });

  it('歌曲卡封面是宿主内联的背景图：铺满、居中、不重复，缺了只会露出左上角', () => {
    expect(block(css(), '.fb-np-cover')).toContain('center / cover no-repeat;');
  });

  it('播放键的颜色跟随用户选的播放键样式', () => {
    const key = '.fb-zone[data-zone="playback"] .fb-item[data-kind="normal"]';
    expect(block(css(), `${key}[data-item-id="playPause"]`)).toContain(
      `background-color: ${PLAY.rest.background}; color: ${PLAY.rest.icon};`,
    );
  });

  it('菜单项不画浏览器的焦点框：指针打开菜单时宿主也把焦点放到第一项', () => {
    expect(block(css({ dark: true }), '.fb-item:focus')).toContain('outline: none;');
  });

  it('深浅两档各取自己的主题', () => {
    expect(css()).toContain(`color: ${lightTheme.colorNeutralForeground1};`);
    expect(css({ dark: true })).toContain(':root { color-scheme: dark; }');
  });
});
