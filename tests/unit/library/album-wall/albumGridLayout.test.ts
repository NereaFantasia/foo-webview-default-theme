import { describe, expect, it } from 'vitest';
import {
  buildGridItems,
  gridIndexOf,
  placeVisible,
  readingPositionOf,
  stepTileSize,
} from '../../../../src/library/album-wall/albumGridLayout.ts';
import type { AlbumSection } from '../../../../src/library/albumSections.ts';
import { tilesPerRow } from '../../../../src/library/cover-tile/tileGeometry.ts';
import { albumKeyOf } from '../../../../src/host/libraryContract.ts';
import { albumRow } from '../../../fixtures/libraryRows.ts';

const BOUNDS = { min: 128, max: 256 };
const a = albumRow('A', 'X');
const b = albumRow('B', 'X');
const c = albumRow('C', 'X');
const d = albumRow('D', 'X');
const e = albumRow('E', 'X');

describe('stepTileSize', () => {
  // 内宽 947、间距 16：128 排 7 列，136～152 排 6 列，160～192 排 5 列，200 以上排 4 列
  const step = (current: number, notches: number) =>
    stepTileSize(current, notches, 8, BOUNDS, (size) => tilesPerRow(947, size, 16));

  it('一格换一档列数，跳过列数不变的值', () => {
    expect(step(160, 1)).toBe(200);
    expect(step(160, -1)).toBe(152);
    expect(step(160, -2)).toBe(128);
  });

  it('到极值也换不了列时不动，多出的格数不算；零格不动', () => {
    expect(step(200, 1)).toBeUndefined();
    expect(step(160, 6)).toBe(200);
    expect(step(128, -1)).toBeUndefined();
    expect(step(160, 0)).toBeUndefined();
  });
});

describe('条目流', () => {
  const sections: AlbumSection[] = [
    { key: 'Jazz', albums: [a, b, c] },
    { key: 'Rock', albums: [d] },
    { key: null, albums: [e] },
  ];

  it('每节一个节头，节内按列数切行；折叠的节只出节头', () => {
    const items = buildGridItems(sections, new Set(['Rock']), 2, {
      headers: true,
      repeats: false,
    });
    expect(
      items.map((item) =>
        item.kind === 'header'
          ? `h:${item.section.key}${item.collapsed ? '-' : '+'}`
          : item.albums.map((album) => album.name).join(''),
      ),
    ).toEqual(['h:Jazz+', 'AB', 'C', 'h:Rock-', 'h:null+', 'E']);
  });

  it('平铺档不出节头，也就没有可折叠的节', () => {
    const items = buildGridItems([{ key: null, albums: [a, b, c] }], new Set([null]), 2, {
      headers: false,
      repeats: false,
    });
    expect(items.map((item) => item.kind)).toEqual(['row', 'row']);
  });

  it('列数变了行跟着重切，图块跨行用同一个键', () => {
    const narrow = buildGridItems(sections, new Set(), 2, { headers: true, repeats: false });
    const wide = buildGridItems(sections, new Set(), 3, { headers: true, repeats: false });
    const layout = { tileSize: 100, spacing: 10 };
    const rowsOf = (items: typeof narrow) =>
      items.map((_, index) => ({ index, start: index * 50 }));
    const before = placeVisible(narrow, rowsOf(narrow), layout);
    const after = placeVisible(wide, rowsOf(wide), layout);
    const cBefore = before.find((tile) => tile.album === c);
    const cAfter = after.find((tile) => tile.album === c);
    expect(cBefore).toMatchObject({ key: albumKeyOf(c), index: 2, column: 0, x: 0 });
    expect(cAfter).toMatchObject({ key: albumKeyOf(c), index: 1, column: 2, x: 220 });
  });

  it('艺术家档的副本带上节键，两块不撞键', () => {
    const repeated: AlbumSection[] = [
      { key: 'A', albums: [a] },
      { key: 'B', albums: [a] },
    ];
    const items = buildGridItems(repeated, new Set(), 4, { headers: true, repeats: true });
    const tiles = placeVisible(
      items,
      items.map((_, index) => ({ index, start: 0 })),
      { tileSize: 100, spacing: 0 },
    );
    expect(tiles.map((tile) => tile.key)).toEqual([`A\0${albumKeyOf(a)}`, `B\0${albumKeyOf(a)}`]);
  });

  it('找一张专辑画在哪：先认给定的节，没有就取第一块；看不见时为 undefined', () => {
    const repeated: AlbumSection[] = [
      { key: 'A', albums: [b, a] },
      { key: 'B', albums: [a] },
    ];
    const items = buildGridItems(repeated, new Set(), 4, { headers: true, repeats: true });
    expect(gridIndexOf(items, albumKeyOf(a))).toEqual({ index: 1, column: 1 });
    expect(gridIndexOf(items, albumKeyOf(a), 'B')).toEqual({ index: 3, column: 0 });
    expect(gridIndexOf(items, albumKeyOf(a), 'Z')).toEqual({ index: 1, column: 1 });
    expect(gridIndexOf(items, albumKeyOf(e))).toBeUndefined();
  });

  it('阅读顺序里的位置跳过节头', () => {
    const items = buildGridItems(sections, new Set(), 2, { headers: true, repeats: false });
    expect(readingPositionOf(items, { index: 1, column: 1 })).toBe(1);
    expect(readingPositionOf(items, { index: 2, column: 0 })).toBe(2);
    expect(readingPositionOf(items, { index: 5, column: 0 })).toBe(4);
  });
});
