// @vitest-environment jsdom
import { act, createElement, StrictMode, useEffect, useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import {
  readTableSort,
  tableViewCodec,
  useSelectionRestore,
} from '../../../src/table/useTableSnapshot.ts';

const TEXT = {
  encode: (value: string) => value,
  decode: (value: unknown) => (typeof value === 'string' ? value : undefined),
};

describe('表格快照随刷新记录写出与读回', () => {
  it('滚动、焦点行与调用方的那一项原样读回', () => {
    const codec = tableViewCodec(TEXT);
    const view = { scrollTop: 480, scrollLeft: 12, focus: 'track-9', extra: 'channel-a' };
    expect(codec.decode(JSON.parse(JSON.stringify(codec.encode(view))))).toEqual(view);
    expect(codec.decode({ scrollTop: 0, focus: null, extra: 'x' })).toEqual({
      scrollTop: 0,
      focus: null,
      extra: 'x',
    });
  });

  it('选中不写进刷新的记录', () => {
    const codec = tableViewCodec(TEXT);
    const view = { scrollTop: 0, focus: 'a', selected: ['a', 'b'], extra: 'x' };
    expect(codec.encode(view)).not.toHaveProperty('selected');
  });

  it('滚动、焦点或调用方那一项认不出时整份不要', () => {
    const codec = tableViewCodec(TEXT);
    expect(codec.decode({ scrollTop: '480', focus: null, extra: 'x' })).toBeUndefined();
    expect(codec.decode({ scrollTop: 0, focus: 3, extra: 'x' })).toBeUndefined();
    expect(codec.decode({ scrollTop: 0, focus: null, extra: 3 })).toBeUndefined();
  });

  it('排序：null 是不排序，认不出的列答 undefined', () => {
    expect(readTableSort(null)).toBeNull();
    expect(readTableSort({ column: 'title', descending: true })).toEqual({
      column: 'title',
      descending: true,
    });
    expect(readTableSort({ column: 'mood', descending: true })).toBeUndefined();
    expect(readTableSort({ column: 'title' })).toBeUndefined();
  });
});

describe('后退、前进交还的选中', () => {
  it('挂上的那次提交里就交还时，StrictMode 把页面清空选中的 effect 再跑一遍，选中仍落下', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let selected: readonly string[] = ['stale'];
    const table = {
      selectKeys: (keys: readonly string[]) => {
        selected = keys;
      },
    };
    function Page() {
      // 页面换了一批行时清空选中，挂上时也跑；声明在交还之前
      useEffect(() => {
        selected = [];
      }, []);
      const hold = useSelectionRestore(useRef(table));
      const landed = useRef(false);
      useLayoutEffect(() => {
        if (landed.current) return;
        landed.current = true;
        hold(['a', 'c']);
      });
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(StrictMode, null, createElement(Page))));
    expect(selected).toEqual(['a', 'c']);
    act(() => root.unmount());
  });
});
