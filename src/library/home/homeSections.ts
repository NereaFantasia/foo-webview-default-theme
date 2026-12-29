import { atom, type Atom } from 'jotai/vanilla';
import type { MessageKey } from '../../i18n/en.ts';
import { moveOrder } from '../../kit/listReorder.ts';
import { defineLocalPref } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';

/**
 * 首页的行，按缺省次序排列，带各自的行名。横幅、最新发布、推荐歌单等公共推荐在发现页。
 * 「我的频道」是新建与管理频道的唯一入口，能挪动，不能关闭
 */
export const HOME_SECTIONS = [
  { id: 'quick', label: 'home.quick' },
  { id: 'recent-played', label: 'home.recentPlayed' },
  { id: 'for-you', label: 'home.forYou' },
  { id: 'shelves', label: 'home.shelves' },
  { id: 'album-picks', label: 'home.albumPicks' },
  { id: 'style', label: 'home.style' },
  { id: 'radar', label: 'home.radar' },
  { id: 'because', label: 'home.because' },
  { id: 'added', label: 'home.added' },
  { id: 'gems', label: 'home.rediscover' },
  { id: 'daily-picks', label: 'home.dailyPicks' },
  { id: 'channels', label: 'home.channels' },
  { id: 'artist-new', label: 'home.artistNew' },
  { id: 'new-tracks', label: 'home.newTracks' },
  { id: 'charts', label: 'home.charts' },
  { id: 'most-played', label: 'home.mostPlayed' },
  { id: 'on-this-day', label: 'home.onThisDay' },
  { id: 'overview', label: 'home.library' },
] as const satisfies readonly {
  readonly id: string;
  readonly label: MessageKey;
}[];

export type HomeSection = (typeof HOME_SECTIONS)[number]['id'];

/** 在线的几行：都关掉时不必再劝人下载网易云组件 */
export const HOME_ONLINE_SECTIONS = [
  'recent-played',
  'for-you',
  'shelves',
  'album-picks',
  'style',
  'radar',
  'because',
  'artist-new',
  'new-tracks',
  'charts',
] as const satisfies readonly HomeSection[];

/** 要读播放统计的几行：都关掉时首页不读 */
export const HOME_STATISTICS_SECTIONS = [
  'quick',
  'gems',
  'daily-picks',
  'most-played',
  'on-this-day',
  'overview',
] as const satisfies readonly HomeSection[];

/** 首页的一行在这台机器上的摆法：排第几、是否开启 */
export interface HomeSlot {
  readonly id: HomeSection;
  readonly shown: boolean;
}

export const HOME_SECTIONS_KEY = 'default-theme.home-layout.v1';

const isSection = (value: string): value is HomeSection =>
  HOME_SECTIONS.some(({ id }) => id === value);

/** 页面上名为 `name` 的行（`HomeRow` 的 `section`）属于哪一项：平台分组有几行，同属一项。不可编辑的行为 null */
export function homeSectionOf(name: string): HomeSection | null {
  if (name.startsWith('shelf:')) return 'shelves';
  return isSection(name) ? name : null;
}

/** 不能关闭的行 */
export const HOME_ALWAYS_SHOWN: HomeSection = 'channels';

const DEFAULT_LAYOUT: readonly HomeSlot[] = HOME_SECTIONS.map(({ id }) => ({ id, shown: true }));

/**
 * 存档是按页面次序排列的行名，逗号分隔，名字前带 `-` 的是关闭的行。
 * 无法识别与重复的名字丢弃。存档里没有的行开着补上，插在缺省次序里它前面、存档里也有的那一行之后
 */
function parseLayout(raw: string): readonly HomeSlot[] {
  const slots: HomeSlot[] = [];
  for (const token of raw.split(',')) {
    const id = token.startsWith('-') ? token.slice(1) : token;
    if (isSection(id) && !slots.some((slot) => slot.id === id))
      slots.push({ id, shown: id === token || id === HOME_ALWAYS_SHOWN });
  }
  let after = -1;
  for (const section of HOME_SECTIONS) {
    const at = slots.findIndex((slot) => slot.id === section.id);
    if (at < 0) slots.splice(++after, 0, { id: section.id, shown: true });
    else after = at;
  }
  return slots;
}

const pref = defineLocalPref<readonly HomeSlot[]>({
  key: HOME_SECTIONS_KEY,
  fallback: DEFAULT_LAYOUT,
  parse: parseLayout,
  format: (layout) => layout.map(({ id, shown }) => (shown ? id : `-${id}`)).join(','),
});

/** 全部行按页面上的次序，含关掉的；`loadHomeSections` 之前是缺省次序，全部开着 */
export const homeLayoutAtom: Atom<readonly HomeSlot[]> = pref.atom;

/** 关掉的行 */
export const homeHiddenSectionsAtom: Atom<readonly HomeSection[]> = atom((get) =>
  get(pref.atom)
    .filter((slot) => !slot.shown)
    .map((slot) => slot.id),
);

/** 读取存档并写入 `store`。首页的服务装配时调用一次 */
export function loadHomeSections(store: Store): void {
  pref.load(store);
}

/** 打开或关闭一行，位置不变，立即生效并写回存档。「我的频道」不能关闭 */
export function showHomeSection(store: Store, section: HomeSection, shown: boolean): void {
  if (!shown && section === HOME_ALWAYS_SHOWN) return;
  pref.set(
    store,
    store.get(pref.atom).map((slot) => (slot.id === section ? { id: section, shown } : slot)),
  );
}

/**
 * 把一行挪到插入位 `slot`：取值 0 到行数，k 表示插在第 k 行之前，等于行数表示放到末尾；关闭的行也计入。
 * 落在原位或越界时不移动
 */
export function placeHomeSection(store: Store, section: HomeSection, slot: number): void {
  const layout = store.get(pref.atom);
  const order = moveOrder(
    layout.length,
    layout.findIndex((item) => item.id === section),
    slot,
  );
  if (order)
    setHomeLayout(
      store,
      order.flatMap((at) => layout[at] ?? []),
    );
}

/** 换成一份完整的摆法，如撤销「恢复默认」 */
export function setHomeLayout(store: Store, layout: readonly HomeSlot[]): void {
  pref.set(store, layout);
}

export const isDefaultHomeLayout = (layout: readonly HomeSlot[]): boolean =>
  layout.every((slot, at) => slot.shown && slot.id === DEFAULT_LAYOUT[at]?.id);

/** 恢复缺省次序，全部打开 */
export function resetHomeSections(store: Store): void {
  pref.set(store, DEFAULT_LAYOUT);
}

/** 这几行里至少有一行开着 */
export function anyHomeSectionShown(
  hidden: readonly HomeSection[],
  sections: readonly HomeSection[],
): boolean {
  return sections.some((section) => !hidden.includes(section));
}
