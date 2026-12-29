import type { MessageKey } from '../../i18n/en.ts';
import type { Translate } from '../../i18n/translate.ts';
import type { MusicStaff } from '../../server/musicFacts.ts';
import { findInfoTag, type InfoTag } from './trackInfoModel.ts';

/** 一个角色读哪些标签；次序就是同一个人的几个角色的次序 */
const ROLES: readonly (readonly [MessageKey, ...string[]])[] = [
  ['trackInfo.performer', 'PERFORMER'],
  ['trackInfo.composer', 'COMPOSER'],
  ['trackInfo.lyricist', 'LYRICIST', 'LYRICS BY', 'WRITER'],
  ['trackInfo.arranger', 'ARRANGER'],
  ['trackInfo.conductor', 'CONDUCTOR'],
  ['trackInfo.orchestra', 'ORCHESTRA'],
  ['trackInfo.ensemble', 'ENSEMBLE'],
  ['trackInfo.producer', 'PRODUCER'],
  ['trackInfo.engineer', 'ENGINEER'],
  ['trackInfo.mixer', 'MIXER', 'MIXED BY'],
  ['trackInfo.remixer', 'REMIXER', 'MIXARTIST'],
  ['trackInfo.label', 'LABEL', 'PUBLISHER'],
];

/** 演奏者标签常写成「姓名（乐器）」，括号里可以有几样 */
const WITH_PART = /^(.*\S)\s*[(（]([^()（）]+)[)）]$/;
const PART_SEPARATOR = /\s*[、,，;；]\s*/;

/**
 * 由标签得出制作名单，同一个人的几个角色合成一条。只有厂牌，或演奏者写的都是曲目艺人本人时答空：
 * 这些名字页头已经有了
 */
export function trackStaff(
  tags: readonly InfoTag[],
  artists: readonly string[],
  t: Translate,
): readonly MusicStaff[] {
  const people = new Map<string, Set<string>>();
  let informative = false;
  for (const [label, ...names] of ROLES)
    for (const value of findInfoTag(tags, names)) {
      const part = label === 'trackInfo.performer' ? WITH_PART.exec(value) : null;
      const name = (part?.[1] ?? value).trim();
      if (!name) continue;
      const known = label === 'trackInfo.performer' && !part && artists.includes(name);
      if (!known && label !== 'trackInfo.label') informative = true;
      const roles = people.get(name) ?? new Set();
      for (const role of part?.[2]?.split(PART_SEPARATOR) ?? [t(label)]) if (role) roles.add(role);
      people.set(name, roles);
    }
  return informative
    ? [...people].map(([name, roles]) => ({ ref: null, name, roles: [...roles] }))
    : [];
}

/** 平台分组的名单里，同一个人在几组各有一条；不分组显示时合成一条 */
export function mergeStaff(staff: readonly MusicStaff[]): readonly MusicStaff[] {
  const people = new Map<string, MusicStaff>();
  for (const { ref, name, roles, avatar } of staff) {
    const person = { ref, name, roles, ...(avatar ? { avatar } : {}) };
    const key = person.ref?.id ?? person.name;
    const known = people.get(key);
    people.set(
      key,
      known ? { ...known, roles: [...new Set([...known.roles, ...person.roles])] } : person,
    );
  }
  return [...people.values()];
}

/** 按平台的分组排，组的次序是第一次出现的次序；平台没有分组时答 null */
export function staffGroups(
  staff: readonly MusicStaff[],
): readonly (readonly [title: string, people: readonly MusicStaff[]])[] | null {
  const groups = new Map<string, MusicStaff[]>();
  for (const person of staff) {
    if (person.group === undefined) return null;
    const members = groups.get(person.group);
    if (members) members.push(person);
    else groups.set(person.group, [person]);
  }
  return groups.size ? [...groups] : null;
}

const personKey = (name: string) => name.trim().toLocaleLowerCase().split(/\s+/).sort().join(' ');

/** 两处写的是不是同一个人，不分大小写。日文人名的罗马字常把姓、名对调着写，次序不同也算 */
export const samePerson = (left: string, right: string) => personKey(left) === personKey(right);

/** 没有头像时圆里写的字：拉丁文字取首尾两个词的首字母，其余取第一个字 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const first = [...(words[0] ?? '')][0] ?? '';
  if (!/\p{Script=Latin}/u.test(first)) return first;
  const last = words.length > 1 ? ([...(words.at(-1) ?? '')][0] ?? '') : '';
  return (first + last).toLocaleUpperCase();
}
