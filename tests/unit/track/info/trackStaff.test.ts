import { expect, it } from 'vitest';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import type { MusicStaff } from '../../../../src/server/musicFacts.ts';
import {
  initials,
  mergeStaff,
  samePerson,
  staffGroups,
  trackStaff,
} from '../../../../src/track/info/trackStaff.ts';

const t = createTranslate(zhCN, {});
const staff = (tags: Record<string, readonly string[]>, artists: readonly string[] = []) =>
  trackStaff(
    Object.entries(tags).map(([name, values]) => ({ name, values })),
    artists,
    t,
  ).map(({ name, roles }) => [name, ...roles]);

it('同一个人的几个角色合成一条，演奏者括号里的乐器拆开当角色，标签名不分大小写', () => {
  expect(
    staff({
      Composer: ['Ida Marlowe', 'Jonas Quill'],
      LYRICIST: ['Ida Marlowe'],
      PERFORMER: ['Ida Marlowe（人声、钢琴）', 'Theo Brandt (cello)', '某人'],
      LABEL: ['Northpier Records'],
    }),
  ).toEqual([
    ['Ida Marlowe', '人声', '钢琴', '作曲', '作词'],
    ['Theo Brandt', 'cello'],
    ['某人', '演奏'],
    ['Jonas Quill', '作曲'],
    ['Northpier Records', '厂牌'],
  ]);
});

it('只有厂牌，或演奏者写的都是曲目艺人时没有名单；有别的角色或写了乐器时照列', () => {
  expect(staff({ PERFORMER: ['甲', '乙'] }, ['甲', '乙'])).toEqual([]);
  expect(staff({ PERFORMER: ['甲（鼓）'] }, ['甲'])).toEqual([['甲', '鼓']]);
  expect(staff({ PERFORMER: ['甲'], MIXER: ['丙'] }, ['甲'])).toEqual([
    ['甲', '演奏'],
    ['丙', '混音'],
  ]);
  expect(staff({ COMPOSER: [' '] })).toEqual([]);
  expect(staff({ LABEL: ['Northpier Records'] })).toEqual([]);
});

it('没有头像时写首尾两个词的首字母，不是拉丁文字的写第一个字', () => {
  expect(
    ['Ida Marlowe', 'the Boston Symphony orchestra', 'Björk', '小泽征尔', '𠮷田'].map(initials),
  ).toEqual(['IM', 'TO', 'B', '小', '𠮷']);
});

it('同一个人：不分大小写，姓名对调着写也算；只有一部分相同的不算', () => {
  expect(samePerson('Yuki Kajiura', 'yuki  kajiura')).toBe(true);
  expect(samePerson('Yuki Kajiura', 'Kajiura Yuki')).toBe(true);
  expect(samePerson('Yuki Kajiura', 'Yuki')).toBe(false);
  expect(samePerson('梶浦由記', '梶浦由記')).toBe(true);
});

it('平台分了组的名单按组排；不分组显示时同一个人合成一条，角色不重复', () => {
  const ref = { platform: 'am', id: '1' } as const;
  const grouped: readonly MusicStaff[] = [
    { ref, name: 'Ida', roles: ['声乐'], group: '出演艺人' },
    { ref: null, name: 'Theo', roles: ['鼓'], group: '出演艺人' },
    { ref, name: 'Ida', roles: ['编曲', '声乐'], group: '作曲和作词' },
  ];
  expect(staffGroups(grouped)?.map(([title, people]) => [title, people.length])).toEqual([
    ['出演艺人', 2],
    ['作曲和作词', 1],
  ]);
  expect(mergeStaff(grouped)).toEqual([
    { ref, name: 'Ida', roles: ['声乐', '编曲'] },
    { ref: null, name: 'Theo', roles: ['鼓'] },
  ]);
  expect(staffGroups([{ ref: null, name: 'Ida', roles: ['声乐'] }])).toBeNull();
});
