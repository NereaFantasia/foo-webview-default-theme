import { describe, expect, it } from 'vitest';
import {
  DROPDOWN_METRICS,
  dropdownFrame,
  dropdownPanelHeight,
  estimatedShapes,
  flowItemSize,
  itemTops,
  layoutTracks,
  rowHolding,
  scrollTargetFor,
  trackColumnCount,
  trackShapes,
  trackUnits,
  withDropdowns,
  type DropdownPlacement,
} from '../../../../src/library/album-wall/albumDropdown.ts';
import {
  buildGridItems,
  type GridItem,
} from '../../../../src/library/album-wall/albumGridLayout.ts';
import type { AlbumSection } from '../../../../src/library/albumSections.ts';
import { albumKeyOf, type Album } from '../../../../src/host/libraryContract.ts';
import { albumRow } from '../../../fixtures/libraryRows.ts';

const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map((name) => albumRow(name, 'X')) as [
  Album,
  Album,
  Album,
  Album,
  Album,
];
const GAP = 12;
const sections: AlbumSection[] = [
  { key: 'Jazz', albums: [a, b, c] },
  { key: 'Rock', albums: [d, e] },
];

function flow(perRow: number) {
  return buildGridItems(sections, new Set(), perRow, { headers: true, repeats: false });
}

function place(album: Album, id = 1, panel = 300, sectionKey: string | null = null) {
  const placement: DropdownPlacement = { id, album, sectionKey, panel };
  return placement;
}

/** 条目流写成一串：节头 h:键、图块行按专辑名连写、下拉 v:专辑名@列。 */
function shape(items: readonly GridItem[]): string[] {
  return items.map((item) => {
    if (item.kind === 'header') return `h:${item.section.key}`;
    if (item.kind === 'dropdown') return `v:${item.album.name}@${item.column}`;
    return item.albums.map((album) => album.name).join('');
  });
}

/** 排栏用的曲目：只要曲名与碟号 */
const song = (title: string, discNumber = 1) => ({ title, discNumber });

describe('作品与碟', () => {
  it('同一碟里连续两首以上曲名冒号前相同才算一个作品；只有一首、冒号在开头或跨碟的都不成组', () => {
    const shapes = trackShapes([
      song('Spring: I. Allegro', 0),
      song('Spring: II. Largo'),
      song('Intermezzo'),
      song('Summer: I. Allegro'),
      song('Summer: II. Adagio', 2),
      song(': odd', 2),
      song(': odd', 2),
    ]);
    expect(shapes.map((shape) => shape.work)).toEqual([
      'Spring',
      'Spring',
      null,
      null,
      null,
      null,
      null,
    ]);
    // 没有碟号（0）的算第 1 碟
    expect(shapes.map((shape) => shape.disc)).toEqual([1, 1, 1, 1, 2, 2, 2]);
  });

  it('排栏单元：作品整组一个，其余一首一个；碟名只挂在多碟专辑每碟的第一个单元上', () => {
    const shapes = trackShapes([
      song('A: 1'),
      song('A: 2'),
      song('x'),
      song('y', 2),
      song('B: 1', 2),
      song('B: 2', 2),
    ]);
    expect(trackUnits(shapes)).toEqual([
      { first: 0, count: 2, disc: 1, work: 'A' },
      { first: 2, count: 1, disc: null, work: null },
      { first: 3, count: 1, disc: 2, work: null },
      { first: 4, count: 2, disc: null, work: 'B' },
    ]);
    const single = trackUnits(trackShapes([song('x'), song('y')]));
    expect(single.map((unit) => unit.disc)).toEqual([null, null]);
  });

  it('曲目没到时按首数与碟数估：各碟均分，不成组', () => {
    expect(estimatedShapes(5, 2)).toEqual([1, 1, 1, 2, 2].map((disc) => ({ disc, work: null })));
    expect(estimatedShapes(3, 0).map((shape) => shape.disc)).toEqual([1, 1, 1]);
    expect(estimatedShapes(0, 3)).toEqual([]);
  });
});

describe('分栏', () => {
  const plain = (count: number) => trackUnits(estimatedShapes(count, 1));

  it('按宽放得下几栏分几栏，至多三栏；首数少时每栏至少摊到两首', () => {
    expect(trackColumnCount(879, plain(100))).toBe(1);
    expect(trackColumnCount(880, plain(100))).toBe(2);
    expect(trackColumnCount(5000, plain(100))).toBe(3);
    expect([1, 2, 3, 4, 5].map((count) => trackColumnCount(5000, plain(count)))).toEqual([
      1, 1, 2, 2, 3,
    ]);
  });

  it('作品不拆到两栏：放进当前栏会超出平均高一半以上，就整组换到下一栏', () => {
    const { rowHeight, workHeight } = DROPDOWN_METRICS;
    const shapes = trackShapes([
      ...['1', '2', '3', '4', '5', '6'].map((title) => song(title)),
      ...['I', 'II', 'III', 'IV'].map((movement) => song(`W: ${movement}`)),
    ]);
    const layout = layoutTracks(trackUnits(shapes), 2);
    expect(layout.items.find((item) => item.kind === 'work')).toMatchObject({
      column: 1,
      top: 0,
      divided: false,
    });
    expect(layout.tracks.map((track) => track.column)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect(layout.tracks.slice(6).map((track) => track.top)).toEqual(
      [0, 1, 2, 3].map((at) => workHeight + at * rowHeight),
    );
    expect(layout.height).toBe(6 * rowHeight);
  });

  it('同一栏里相邻两个作品之间留出分隔线的位置；碟名是栏里的小标题，后面的作品不画分隔线', () => {
    const { rowHeight: row, workHeight: work, discHeight: disc, workGap: gap } = DROPDOWN_METRICS;
    const shapes = trackShapes([
      song('A: 1'),
      song('A: 2'),
      song('B: 1'),
      song('B: 2'),
      song('x', 2),
      song('y', 2),
    ]);
    const layout = layoutTracks(trackUnits(shapes), 1);
    const second = disc + work + 2 * row + gap;
    const discTwo = second + work + 2 * row;
    expect(layout.items.map((item) => `${item.kind}@${item.top}`)).toEqual([
      'disc@0',
      `work@${disc}`,
      `track@${disc + work}`,
      `track@${disc + work + row}`,
      `work@${second}`,
      `track@${second + work}`,
      `track@${second + work + row}`,
      `disc@${discTwo}`,
      `track@${discTwo + disc}`,
      `track@${discTwo + disc + row}`,
    ]);
    expect(layout.items.filter((item) => item.kind === 'work').map((item) => item.divided)).toEqual(
      [false, true],
    );
    expect(layout.height).toBe(discTwo + disc + 2 * row);
  });
});

describe('面板高', () => {
  const WIDE = 1300;
  const { cover, padding, head } = dropdownFrame(WIDE);

  it('头部加曲目区与上下内边距；不矮于封面，不高于视口减 200', () => {
    expect(dropdownPanelHeight(100, WIDE, 2000)).toBe(cover + 2 * padding);
    expect(dropdownPanelHeight(600, WIDE, 2000)).toBe(600 + head + 2 * padding);
    expect(dropdownPanelHeight(2000, WIDE, 1000)).toBe(800);
  });

  it('窗口矮到放不下封面时以上限为准；上限至少 280', () => {
    expect(dropdownPanelHeight(100, WIDE, 500)).toBe(300);
    expect(dropdownPanelHeight(2000, WIDE, 300)).toBe(DROPDOWN_METRICS.minHeight);
  });

  it('面板窄时曲目排到封面下方：头部不矮于封面', () => {
    const narrow = dropdownFrame(600);
    expect(narrow.narrow).toBe(true);
    expect(narrow.head).toBeGreaterThanOrEqual(narrow.cover);
    expect(dropdownFrame(860).narrow).toBe(false);
  });
});

describe('插进条目流', () => {
  it('插在那张专辑所在行的后面，箭头指它所在的列；占的高是面板高加一个行间距', () => {
    const items = withDropdowns(flow(2), [place(b)], GAP);
    expect(shape(items)).toEqual(['h:Jazz', 'AB', 'v:B@1', 'C', 'h:Rock', 'DE']);
    const dropdown = items[2];
    expect(dropdown?.kind === 'dropdown' && dropdown.size).toBe(300 + GAP);
    expect(dropdown?.kind === 'dropdown' && dropdown.sectionKey).toBe('Jazz');
  });

  it('列数变了：跟着那张专辑挂到它新的所在行后面', () => {
    expect(shape(withDropdowns(flow(2), [place(c)], GAP))).toEqual([
      'h:Jazz',
      'AB',
      'C',
      'v:C@0',
      'h:Rock',
      'DE',
    ]);
    expect(shape(withDropdowns(flow(3), [place(c)], GAP))).toEqual([
      'h:Jazz',
      'ABC',
      'v:C@2',
      'h:Rock',
      'DE',
    ]);
  });

  it('换行时新旧两条同在；同一行只挂排在前面的那条', () => {
    expect(shape(withDropdowns(flow(2), [place(d, 2), place(a, 1)], GAP))).toEqual([
      'h:Jazz',
      'AB',
      'v:A@0',
      'C',
      'h:Rock',
      'DE',
      'v:D@0',
    ]);
    expect(shape(withDropdowns(flow(2), [place(b, 2), place(a, 1)], GAP))).toEqual([
      'h:Jazz',
      'AB',
      'v:B@1',
      'C',
      'h:Rock',
      'DE',
    ]);
  });

  it('专辑被折叠、被过滤掉或不在清单里时不插', () => {
    const folded = buildGridItems(sections, new Set(['Rock']), 2, {
      headers: true,
      repeats: false,
    });
    expect(shape(withDropdowns(folded, [place(d)], GAP))).toEqual(shape(folded));
    expect(shape(withDropdowns(flow(2), [place(albumRow('Z', 'X'))], GAP))).toEqual(shape(flow(2)));
  });

  it('同一张在几节里各有一块：先挂被点那一节的，那一节没有再挂第一块', () => {
    const repeated: AlbumSection[] = [
      { key: 'X', albums: [a, b] },
      { key: 'Y', albums: [c, b] },
    ];
    const items = buildGridItems(repeated, new Set(), 2, { headers: true, repeats: true });
    expect(rowHolding(items, albumKeyOf(b), 'Y')).toMatchObject({ index: 3, column: 1 });
    expect(rowHolding(items, albumKeyOf(b), 'Z')).toMatchObject({ index: 1, column: 1 });
    expect(shape(withDropdowns(items, [place(b, 1, 300, 'Y')], GAP))).toEqual([
      'h:X',
      'AB',
      'h:Y',
      'CB',
      'v:B@1',
    ]);
  });

  it('没有下拉时照抄一份，不改入参', () => {
    const items = flow(2);
    const copy = withDropdowns(items, [], GAP);
    expect(copy).toEqual(items);
    expect(copy).not.toBe(items);
  });
});

describe('条目的高与上沿', () => {
  it('图块行、节头与下拉各按自己的高；上沿逐项累加，末尾多一项是总高', () => {
    const items = withDropdowns(flow(2), [place(b)], GAP);
    const sizeOf = (item: GridItem) => flowItemSize(item, 200, 32);
    expect(items.map(sizeOf)).toEqual([32, 200, 312, 200, 32, 200]);
    expect(itemTops(items, sizeOf)).toEqual([0, 32, 232, 544, 744, 776, 976]);
  });
});

describe('展开时的滚动目标', () => {
  const base = { viewport: 600, gap: GAP, maxScroll: 5000 };
  const keep = DROPDOWN_METRICS.viewportReserve - GAP;

  it('行与下拉都放得下、底下还留一个行间距：不滚', () => {
    expect(
      scrollTargetFor({
        ...base,
        scrollTop: 100,
        rowTop: 200,
        dropdownTop: 440,
        dropdownBottom: 688,
      }),
    ).toBe(100);
  });

  it('放不下：滚到下拉底边连同行间距贴视口底边', () => {
    expect(
      scrollTargetFor({
        ...base,
        scrollTop: 100,
        rowTop: 400,
        dropdownTop: 640,
        dropdownBottom: 900,
      }),
    ).toBe(900 + GAP - 600);
  });

  it('行加下拉比视口还高：行顶可以滚出视口，下拉上面留出预留高减行间距那么高的一截', () => {
    expect(
      scrollTargetFor({
        ...base,
        scrollTop: 100,
        rowTop: 400,
        dropdownTop: 640,
        dropdownBottom: 1300,
      }),
    ).toBe(640 - keep);
    // 下拉到了高度上限：底边贴视口底边时，上面正好留出那一截
    const capped = 600 - DROPDOWN_METRICS.viewportReserve;
    expect(
      scrollTargetFor({
        ...base,
        scrollTop: 100,
        rowTop: 400,
        dropdownTop: 640,
        dropdownBottom: 640 + capped,
      }),
    ).toBe(640 - keep);
    // 那一行比预留的矮：整行留在视口里
    expect(
      scrollTargetFor({
        ...base,
        scrollTop: 100,
        rowTop: 400,
        dropdownTop: 500,
        dropdownBottom: 1300,
      }),
    ).toBe(400);
  });

  it('行顶在视口上面：往上滚到行顶露出来为止', () => {
    expect(
      scrollTargetFor({
        ...base,
        scrollTop: 500,
        rowTop: 450,
        dropdownTop: 690,
        dropdownBottom: 800,
      }),
    ).toBe(450);
  });

  it('夹在 0 与动画结束后能滚到的最低处之间', () => {
    const shape = { rowTop: 400, dropdownTop: 640, dropdownBottom: 900 };
    expect(scrollTargetFor({ ...base, ...shape, scrollTop: 100, maxScroll: 250 })).toBe(250);
    expect(scrollTargetFor({ ...base, ...shape, scrollTop: 100, maxScroll: -5 })).toBe(0);
  });
});
