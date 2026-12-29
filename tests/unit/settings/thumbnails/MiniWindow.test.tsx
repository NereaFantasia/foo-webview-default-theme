import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MiniWindow } from '../../../../src/settings/thumbnails/MiniWindow.tsx';
import type { PlayerBarStyle } from '../../../../src/theme/playerBarStyle.ts';

const markup = (bar: PlayerBarStyle) => renderToStaticMarkup(<MiniWindow bar={bar} />);

describe('MiniWindow', () => {
  it('四种播放栏位置画出四张不同的缩略图：除标题栏外内容卡贴住窗口的顶边与右边，底栏时在播放栏上方收住', () => {
    const [bottom, titlebar, capsule, overhead] = [
      markup('bottom'),
      markup('titlebar'),
      markup('capsule'),
      markup('overhead'),
    ];
    expect(new Set([bottom, titlebar, capsule, overhead]).size).toBe(4);
    expect(bottom).toContain('height="716"');
    expect(titlebar).toContain('height="736"');
    expect(capsule).toContain('height="824"');
    expect(overhead).toContain('height="824"');
  });

  it('每种形态的三档各画一版，互不相同；底部通栏档越小内容卡越高', () => {
    for (const bar of ['bottom', 'titlebar', 'capsule'] as const) {
      const sizes = ['large', 'medium', 'small'] as const;
      const html = sizes.map((size) => renderToStaticMarkup(<MiniWindow bar={bar} size={size} />));
      expect(new Set(html).size, bar).toBe(3);
    }
    const height = (size: 'large' | 'medium' | 'small') =>
      renderToStaticMarkup(<MiniWindow bar="bottom" size={size} />);
    expect(height('large')).toContain('height="716"');
    expect(height('medium')).toContain('height="724"');
    expect(height('small')).toContain('height="756"');
  });

  it('聚焦时只取播放栏所在的一带：标题栏取窗口顶部，其余取底部', () => {
    const focus = (bar: 'bottom' | 'titlebar' | 'capsule') =>
      renderToStaticMarkup(<MiniWindow bar={bar} focus />);
    expect(focus('bottom')).toContain('viewBox="0 592 1280 208"');
    expect(focus('capsule')).toContain('viewBox="0 592 1280 208"');
    expect(focus('titlebar')).toContain('viewBox="0 0 1280 208"');
    expect(markup('bottom')).toContain('viewBox="0 0 1280 800"');
  });

  it('同一页放几张时裁剪的 id 互不重复，不然后画的会借用先画的那份', () => {
    const html = renderToStaticMarkup(
      <>
        <MiniWindow bar="bottom" />
        <MiniWindow bar="capsule" />
      </>,
    );
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('封面占位是灰色骨架块，没有渐变，也不带调色板里的色相', () => {
    for (const bar of ['bottom', 'titlebar', 'capsule'] as const) {
      const html = markup(bar);
      expect(html, bar).not.toContain('linearGradient');
      expect(html, bar).not.toContain('stop-color');
      expect(html, bar).not.toMatch(/Palette/i);
    }
  });

  it('只是示意，对读屏隐藏，不能取得焦点', () => {
    const html = markup('bottom');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
  });
});
