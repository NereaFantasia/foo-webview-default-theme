import type { Atom } from 'jotai/vanilla';
import type { MessageKey } from '../../i18n/en.ts';
import { defineLocalPref } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { presetOf } from '../../track/queryPresets.ts';
import type { HomeChannel } from './homeChannels.ts';
import { homeGemQuery } from './homeModel.ts';

export interface HomeChannelTemplate {
  readonly id: string;
  readonly label: MessageKey;
  readonly query: string;
  readonly statistics: boolean;
}

export const HOME_CHANNEL_TEMPLATES: readonly HomeChannelTemplate[] = [
  {
    id: 'rated',
    label: 'home.templateRated',
    query: presetOf('highRated').query,
    statistics: false,
  },
  { id: 'lossless', label: 'query.lossless', query: presetOf('lossless').query, statistics: false },
  {
    id: 'forgotten',
    label: 'home.templateForgotten',
    query: homeGemQuery('forgotten'),
    statistics: true,
  },
  { id: 'unplayed', label: 'home.unplayed', query: homeGemQuery('unplayed'), statistics: true },
  {
    id: 'lapsed',
    label: 'home.templateLapsed',
    query: '%play_count% GREATER 4 AND NOT %last_played% DURING LAST 4 WEEKS',
    statistics: true,
  },
  {
    id: 'recent',
    label: 'home.templateRecent',
    query: '%last_played% DURING LAST 2 WEEKS AND %play_count% GREATER 2',
    statistics: true,
  },
];

export type HomeChannelDraft = Pick<HomeChannel, 'name' | 'query' | 'sort'>;

/** 模板当作频道打开时的 id 前缀；已保存频道的 id 是 UUID，不会与它相同 */
const TEMPLATE_PREFIX = 'template:';

/** 模板当作频道打开与播放：按随机排序，名字由调用方按当前语言给出 */
export function templateChannel(template: HomeChannelTemplate, name: string): HomeChannel {
  return { id: TEMPLATE_PREFIX + template.id, name, query: template.query, sort: 'random' };
}

/** 频道 id 对应的模板；已保存频道的 id 答 undefined */
export function templateOfChannel(id: string): HomeChannelTemplate | undefined {
  return id.startsWith(TEMPLATE_PREFIX)
    ? HOME_CHANNEL_TEMPLATES.find((template) => TEMPLATE_PREFIX + template.id === id)
    : undefined;
}

export const HOME_TEMPLATES_HIDDEN_KEY = 'default-theme.home.channel-templates.v1';

/** 不在首页显示的模板，逗号分隔的模板 id */
const hiddenPref = defineLocalPref<readonly string[]>({
  key: HOME_TEMPLATES_HIDDEN_KEY,
  fallback: [],
  parse: (raw) =>
    raw.split(',').filter((id) => HOME_CHANNEL_TEMPLATES.some((template) => template.id === id)),
  format: (ids) => ids.join(','),
});

export const hiddenTemplatesAtom: Atom<readonly string[]> = hiddenPref.atom;

/** 读取存档并写入 `store`。首页的服务装配时调用一次 */
export function loadHiddenTemplates(store: Store): void {
  hiddenPref.load(store);
}

export function hideTemplate(store: Store, id: string): void {
  const hidden = store.get(hiddenPref.atom);
  if (!hidden.includes(id)) hiddenPref.set(store, [...hidden, id]);
}
