import type { MessageKey } from '../i18n/en.ts';
import { BUILTIN_MESSAGES, type Translate } from '../i18n/translate.ts';
import { SETTINGS_INDEX, type SettingsEntry } from './settingsIndex.ts';
import {
  SETTINGS_SUBPAGE_LABELS,
  SETTINGS_SUBPAGES,
  sectionOf,
  type SettingsSection,
} from './settingsNav.ts';
import { matchPinyin } from './settingsPinyin.ts';

export interface SettingsHit {
  readonly entry: SettingsEntry;
  readonly title: string;
  /** 所在的位置，如「外观 › 窗口背景」。分区本身是空串 */
  readonly path: string;
}

/** 一项设置参与匹配的文字，都是小写 */
interface Texts {
  readonly title: string;
  readonly english: string;
  readonly words: readonly string[];
  readonly path: string;
}

/** 只有所在位置匹配的名次。整个查找词都只匹配位置时，这一项不算结果 */
const PATH_RANK = 7;

/** 拉丁字母开头的词从单词的开头匹配，拼音因此不会匹配到英文单词的中间 */
function contains(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!/[a-z]/.test(word.charAt(0)) || !/[a-z]/.test(text.charAt(at - 1))) return true;
  }
  return false;
}

/** 一个词匹配到的名次，数字小的排在前面，没有匹配时为 null。先比较文字，再比较拼音 */
function rankOf({ title, english, words, path }: Texts, word: string): number | null {
  if (title.startsWith(word)) return 0;
  if (contains(title, word)) return 1;
  if (contains(english, word)) return 2;
  if (words.some((text) => contains(text, word))) return 3;
  // 输入法上屏前的拼音带隔音符。单个字母匹配的项太多，不按拼音匹配
  const letters = word.replaceAll("'", '');
  if (/^[a-z]{2,}$/.test(letters)) {
    const match = matchPinyin(title, letters);
    if (match) return match === 'full' ? 4 : 5;
    if (words.some((text) => matchPinyin(text, letters))) return 6;
  }
  return contains(path, word) ? PATH_RANK : null;
}

/** 每个词都要匹配，返回各词名次之和 */
function scoreOf(texts: Texts, words: readonly string[]): number | null {
  const ranks: number[] = [];
  for (const word of words) {
    const rank = rankOf(texts, word);
    if (rank === null) return null;
    ranks.push(rank);
  }
  if (ranks.every((rank) => rank === PATH_RANK)) return null;
  return ranks.reduce((sum, rank) => sum + rank, 0);
}

/**
 * 按名称、选项名与拼音查找设置。`sections` 是此刻列在目录里的分区，不在其中的分区的设置不出现在结果里。
 * 查找词按空白拆开，每个词都要匹配。界面不是英文时，英文名称同样参与匹配
 */
export function searchSettings(
  query: string,
  t: Translate,
  sections: readonly { readonly id: SettingsSection; readonly label: MessageKey }[],
): readonly SettingsHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const { en } = BUILTIN_MESSAGES;
  const labels = new Map(sections.map(({ id, label }) => [id, label]));
  const page = (id: SettingsEntry['page'], title: MessageKey): SettingsEntry => ({
    title,
    page: id,
    words: [],
    spots: [],
  });
  const entries = [
    ...sections.map(({ id, label }) => page(id, label)),
    ...SETTINGS_SUBPAGES.map((id) => page(id, SETTINGS_SUBPAGE_LABELS[id])),
    ...SETTINGS_INDEX,
  ];
  const scored = entries.flatMap((entry) => {
    const section = labels.get(sectionOf(entry.page));
    if (section === undefined) return [];
    const subpage = SETTINGS_SUBPAGES.find((id) => id === entry.page);
    const places = [section, subpage && SETTINGS_SUBPAGE_LABELS[subpage], entry.card];
    const title = t(entry.title);
    const path = places.flatMap((key) => (key && key !== entry.title ? [t(key)] : [])).join(' › ');
    const texts: Texts = {
      title: title.toLowerCase(),
      english: en[entry.title].toLowerCase(),
      words: entry.words.flatMap((key) => [t(key).toLowerCase(), en[key].toLowerCase()]),
      path: path.toLowerCase(),
    };
    // 输入法上屏前的拼音也可能以空格分开音节，因此再把各词连起来匹配一次
    const scores = [scoreOf(texts, words), scoreOf(texts, [words.join('')])];
    const score = Math.min(...scores.map((value) => value ?? Infinity));
    return score === Infinity ? [] : [{ hit: { entry, title, path }, score }];
  });
  return scored.sort((a, b) => a.score - b.score).map(({ hit }) => hit);
}
