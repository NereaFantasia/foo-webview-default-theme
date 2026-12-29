// @vitest-environment jsdom
import { FluentProvider, Portal, webDarkTheme, webLightTheme } from '@fluentui/react-components';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { MenuThemeOverrideContext, WindowTheme } from '../../../src/theme/MenuSurface.tsx';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

describe('局部主题里换回整窗主题的那一层', () => {
  it('里面弹出层的挂载节点照常定位与分层，不跟着这一层不占版面', () => {
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(
          FluentProvider,
          { theme: webDarkTheme },
          createElement(
            MenuThemeOverrideContext,
            {
              value: {
                theme: webLightTheme,
                className: 'window-theme',
                background: '',
                panelBackground: '',
              },
            },
            createElement(
              WindowTheme,
              null,
              createElement(Portal, null, createElement('span', { 'data-probe': '' })),
            ),
          ),
        ),
      ),
    );
    const mount = document.querySelector('[data-probe]')?.closest('[data-portal-node]');
    if (!mount) throw new Error('弹出层没有挂上');
    expect(mount.classList.contains('window-theme')).toBe(true);
    expect(getComputedStyle(mount).display).not.toBe('contents');
    expect(getComputedStyle(mount).zIndex).toBe('1000000');
    act(() => root.unmount());
    host.remove();
  });
});
