import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { startLocale } from '../../../src/i18n/locale.ts';
import { TrackSubtitle } from '../../../src/track/Subtitle.tsx';

/** 界面语言为 `language` 时写在曲名后面的字 */
function shown(subtitle: string | null, language: string): string {
  const store = createStore();
  startLocale(store, undefined, language).dispose();
  const html = renderToStaticMarkup(
    <Provider store={store}>
      <TrackSubtitle track={{ subtitle }} />
    </Provider>,
  );
  return html.replace(/<[^>]*>/g, '');
}

it('中文界面写出译名；界面不是中文时不写带汉字的；没有译名时不占位置', () => {
  expect(shown('海之幽灵', 'zh-CN')).toBe('海之幽灵');
  expect(shown('海之幽灵', 'en')).toBe('');
  expect(shown('Santa Maria', 'en')).toBe('Santa Maria');
  expect(shown(null, 'zh-CN')).toBe('');
});
