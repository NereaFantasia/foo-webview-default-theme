import { describe, expect, it } from 'vitest';
import {
  axisMarks,
  sectionJump,
  sectionLabelOf,
  sectionsOf,
} from '../../../../src/immersive/jewel-case/shelfSections.ts';

describe('sectionLabelOf', () => {
  // 带变音符号的拉丁字母归入对应的基本字母，汉字归入拼音首字母
  it('按专辑艺人或专辑名排时取首字母', () => {
    expect(sectionLabelOf('albumArtist', 'Miles Davis')).toBe('M');
    expect(sectionLabelOf('albumArtist', 'Émilie Simon')).toBe('E');
    expect(sectionLabelOf('name', 'øya')).toBe('O');
    expect(sectionLabelOf('albumArtist', '陈岸')).toBe('C');
    expect(sectionLabelOf('albumArtist', '许南风')).toBe('X');
    expect(sectionLabelOf('name', '阿飞正传')).toBe('A');
  });

  it('数字与其他文字开头的归「#」', () => {
    expect(sectionLabelOf('name', '24 Preludes, Op. 28')).toBe('#');
    expect(sectionLabelOf('albumArtist', '!!!')).toBe('#');
    expect(sectionLabelOf('albumArtist', 'くるり')).toBe('#');
  });

  // 添加时间与最近播放的值形如「YYYY-MM-DD HH:MM:SS」，只按年份分节
  it('按年份、添加时间、最近播放排时取开头的四位年份', () => {
    expect(sectionLabelOf('year', '1971')).toBe('1971');
    expect(sectionLabelOf('added', '2024-03-09 21:14:05')).toBe('2024');
    expect(sectionLabelOf('lastPlayed', '2026-12-01 08:00:00')).toBe('2026');
  });

  it('取不到值时是空串', () => {
    expect(sectionLabelOf('year', undefined)).toBe('');
    expect(sectionLabelOf('year', '未知')).toBe('');
    expect(sectionLabelOf('albumArtist', '  ')).toBe('');
  });
});

describe('sectionsOf', () => {
  // 汉字排在拉丁字母之前时，同一个字母会出现两次，应分别成节
  it('相邻而相同的并为一节，隔开的同名标签各成一节', () => {
    expect(sectionsOf(['C', 'C', 'L', 'A', 'C'])).toEqual([
      { label: 'C', start: 0, count: 2 },
      { label: 'L', start: 2, count: 1 },
      { label: 'A', start: 3, count: 1 },
      { label: 'C', start: 4, count: 1 },
    ]);
    expect(sectionsOf([])).toEqual([]);
  });
});

describe('sectionJump', () => {
  const labels = ['2025', '2025', '2024', '2024', '2024', '2023'];

  it('往后到下一节的第一张，最后一节里没有可去的', () => {
    expect(sectionJump(labels, 0, 1)).toBe(2);
    expect(sectionJump(labels, 3, 1)).toBe(5);
    expect(sectionJump(labels, 5, 1)).toBe(-1);
  });

  it('往前到最近的节首：不在节首时是本节的第一张', () => {
    expect(sectionJump(labels, 4, -1)).toBe(2);
    expect(sectionJump(labels, 2, -1)).toBe(0);
    expect(sectionJump(labels, 0, -1)).toBe(-1);
  });
});

describe('axisMarks', () => {
  const sections = sectionsOf(['2025', '2024', '2023', '2023', '2022']);
  const room = () => 40;

  it('刻度的位置是节的起点占总张数的比例', () => {
    expect(axisMarks(sections, 5, 1000, room).map((mark) => mark.at)).toEqual([0, 0.2, 0.4, 0.8]);
  });

  // 轴较窄时标签可能重叠，空间不足的标签不显示，只保留刻度
  it('与上一个写出的标签相叠或伸出右端的标签写不下', () => {
    const written = (width: number) =>
      axisMarks(sections, 5, width, room).map((mark) => (mark.fits ? mark.label : null));
    expect(written(1000)).toEqual(['2025', '2024', '2023', '2022']);
    // 宽度为 150 时，各分节的起点为 0、30、60、120，每个标签占 40
    expect(written(150)).toEqual(['2025', null, '2023', null]);
  });
});
