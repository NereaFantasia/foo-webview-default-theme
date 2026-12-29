import type { ShelfSort } from './arrangement.ts';

/** 时间轴的一个分节，由相邻且标签相同的条目组成 */
export interface ShelfSection {
  /** 分节的标签，为首字母或四位年份。没有对应的值时为空串 */
  readonly label: string;
  /** 分节内第一个条目的序号 */
  readonly start: number;
  readonly count: number;
}

/** 分节在时间轴上的刻度 */
export interface AxisMark {
  /** 在轴上的相对位置，0 为第一个条目的左缘，1 为最后一个条目的右缘 */
  readonly at: number;
  readonly label: string;
  /** 是否有足够的空间显示标签。为 false 时只绘制短刻度 */
  readonly fits: boolean;
}

const pinyin = new Intl.Collator('zh-Hans-CN');
/** 拼音首字母，不包含 I、U、V */
const PINYIN_LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ';
/** 各拼音首字母下按拼音排在最前的汉字，与 `PINYIN_LETTERS` 逐位对应 */
const PINYIN_FIRST = '阿八嚓哒妸发旮哈讥咔垃痳拏噢妑七呥扨它穵夕丫帀';

/** 只比较基本字母，忽略变音符号、大小写与全角的差异 */
const latin = new Intl.Collator('en', { sensitivity: 'base' });
const LATIN_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** 查找 `char` 所属的字母，即最后一个首字不排在 `char` 之后的字母。`firsts` 是各字母下排在最前的字，与 `letters` 逐位对应 */
function letterOf(char: string, letters: string, firsts: string, collator: Intl.Collator) {
  for (let at = letters.length - 1; at > 0; at--) {
    if (collator.compare(char, firsts.charAt(at)) >= 0) return letters.charAt(at);
  }
  return letters.charAt(0);
}

/** 文字的首字母。拉丁字母归入 A 至 Z，其中带变音符号的字母与连字归入对应的基本字母。汉字取拼音首字母，其余归入「#」 */
function initialOf(text: string): string {
  const char = [...text.trim()][0] ?? '';
  if (/\p{Script=Latin}/u.test(char)) return letterOf(char, LATIN_LETTERS, LATIN_LETTERS, latin);
  if (/\p{Script=Han}/u.test(char)) return letterOf(char, PINYIN_LETTERS, PINYIN_FIRST, pinyin);
  return '#';
}

/**
 * 专辑所在分节的标签，`value` 是专辑在排序字段上的值。按专辑艺人或专辑名排序时为首字母，
 * 按年份、添加时间或最近播放排序时为值开头的四位年份。没有对应的值时为空串
 */
export function sectionLabelOf(sort: ShelfSort, value: string | number | undefined): string {
  const text = value === undefined ? '' : `${value}`.trim();
  if (!text) return '';
  if (sort === 'albumArtist' || sort === 'name') return initialOf(text);
  return /^\d{4}/.exec(text)?.[0] ?? '';
}

/** 将相邻且标签相同的条目合并为分节。`labels` 是各条目的分节标签 */
export function sectionsOf(labels: readonly string[]): ShelfSection[] {
  const sections: { label: string; start: number; count: number }[] = [];
  labels.forEach((label, at) => {
    const tail = sections[sections.length - 1];
    if (tail && tail.label === label) tail.count += 1;
    else sections.push({ label, start: at, count: 1 });
  });
  return sections;
}

/**
 * 按分节跳转的目标序号。`way` 为 1 时是下一节的第一项。`way` 为 -1 时是本节的第一项，已在节首时为上一节的第一项。
 * 没有目标时为 -1
 */
export function sectionJump(labels: readonly string[], from: number, way: 1 | -1): number {
  const starts = (at: number) => at === 0 || labels[at] !== labels[at - 1];
  for (let at = from + way; at >= 0 && at < labels.length; at += way) {
    if (starts(at)) return at;
  }
  return -1;
}

/**
 * 计算各分节的刻度位置，以及标签是否有足够的空间显示。位置为分节起点的序号与条目总数之比。
 * 标签从起始端依次排列，与上一个显示的标签重叠或超出轴的末端时不显示。`roomOf` 返回标签占用的宽度（像素）
 */
export function axisMarks(
  sections: readonly ShelfSection[],
  count: number,
  width: number,
  roomOf: (label: string) => number,
): AxisMark[] {
  let end = Number.NEGATIVE_INFINITY;
  return sections.map((section) => {
    const at = count > 0 ? section.start / count : 0;
    const left = at * width;
    const room = roomOf(section.label);
    const fits = left >= end && left + room <= width;
    if (fits) end = left + room;
    return { at, label: section.label, fits };
  });
}
