import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AlbumCredits } from '../../../../src/library/detail/AlbumCredits.tsx';

function linesOf(props: Partial<ComponentProps<typeof AlbumCredits>>): string[] {
  const html = renderToStaticMarkup(
    <Provider store={createStore()}>
      <AlbumCredits date="" count={14} seconds={4020} {...props} />
    </Provider>,
  );
  return [...html.matchAll(/<div>([^<]*)<\/div>/g)].map(([, text = '']) => text);
}

describe('专辑页尾', () => {
  it('依次是日期、首数与总时长、厂牌与编号、版权行', () => {
    expect(
      linesOf({
        date: 'August 30, 2019',
        label: 'Harvest',
        catalog: 'SHVL 804',
        copyright: '℗ 1973 Harvest',
      }),
    ).toEqual(['August 30, 2019', '14 songs, 1 hr 7 min', 'Harvest SHVL 804', '℗ 1973 Harvest']);
  });

  it('没有的行不出，总时长不知道时只写首数', () => {
    expect(linesOf({ seconds: null, copyright: null })).toEqual(['14 songs']);
    expect(linesOf({ catalog: 'SHVL 804' })).toEqual(['14 songs, 1 hr 7 min', 'SHVL 804']);
  });

  it('没有编号、版权行里已有厂牌时，厂牌不另写一行', () => {
    expect(linesOf({ label: 'harvest', copyright: '℗ 1973 Harvest Records' })).toEqual([
      '14 songs, 1 hr 7 min',
      '℗ 1973 Harvest Records',
    ]);
    expect(linesOf({ label: 'EMI', copyright: '℗ 1973 Harvest' })).toEqual([
      '14 songs, 1 hr 7 min',
      'EMI',
      '℗ 1973 Harvest',
    ]);
  });
});
