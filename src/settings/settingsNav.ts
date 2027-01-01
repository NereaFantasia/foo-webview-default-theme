import { atom, type Atom } from 'jotai/vanilla';
import type { MessageKey } from '../i18n/en.ts';
import { choice } from '../kit/jsonRead.ts';
import { choiceCodec, defineLocalPref, type PrefStorage } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { historyAtom, type NavHistoryService } from '../nav/navHistory.ts';

/** 设置页的分区，也是目录里的先后 */
export const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'playback',
  'immersive',
  'mini',
  'lyrics',
  'video',
  'music',
  'online',
  'shortcuts',
  'update',
  'about',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** 设置页的子页，都在「歌词」分区里，也是分区页上导航卡的先后 */
export const SETTINGS_SUBPAGES = [
  'lyricsMain',
  'lyricsImmersive',
  'lyricsMini',
  'desktopLyrics',
] as const;
export type SettingsSubpage = (typeof SETTINGS_SUBPAGES)[number];

/** 子页的名称：子页标题与分区页上导航卡的标题 */
export const SETTINGS_SUBPAGE_LABELS: Readonly<Record<SettingsSubpage, MessageKey>> = {
  lyricsMain: 'lyrics.viewMain',
  lyricsImmersive: 'lyrics.viewImmersive',
  lyricsMini: 'lyrics.viewMini',
  desktopLyrics: 'desktopLyrics.title',
};

const SUBPAGE_SECTION: SettingsSection = 'lyrics';

/** 分区本身，或子页所在的分区 */
export function sectionOf(target: SettingsSection | SettingsSubpage): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => section === target) ?? SUBPAGE_SECTION;
}

export const SETTINGS_SECTION_STORAGE_KEY = 'default-theme.settings-section.v1';

// 记住本机上次所在的分区；存档里无法识别的分区按缺省处理。子页不落盘
const pref = defineLocalPref<SettingsSection>({
  key: SETTINGS_SECTION_STORAGE_KEY,
  fallback: 'general',
  ...choiceCodec(SETTINGS_SECTIONS),
});

export interface SettingsNavService {
  /** 设置页此刻显示的分区；在子页里是子页所在的分区 */
  readonly section: Atom<SettingsSection>;
  /** 设置页此刻显示的子页；在分区页上是 null */
  readonly subpage: Atom<SettingsSubpage | null>;
  /** 外面要求落到某个分区或子页，设置页还没把焦点放到页标题上 */
  readonly landing: Atom<boolean>;
  /** 落过去之后要定位的卡或设置项的标题；null 表示落在页标题上 */
  readonly spot: Atom<MessageKey | null>;
  /** 点目录换分区：改写当前这条历史记录，不新增；在子页里换分区，这条记录改记为新分区 */
  select(section: SettingsSection): void;
  /** 从分区页的导航卡进子页，记一条历史 */
  enter(subpage: SettingsSubpage): void;
  /** 子页标题里的上级分区：上一条记录就是那个分区页时等于后退，否则记一条 */
  up(): void;
  /** 从别处进设置页并落到某个分区或子页，记一条历史；已经停在那里时只要求页面落一次焦点 */
  open(target: SettingsSection | SettingsSubpage, spot?: MessageKey): void;
  /** 设置页已把焦点放到页标题上 */
  landed(): void;
  dispose(): void;
}

export interface SettingsNavDeps {
  readonly history: Pick<
    NavHistoryService,
    'navigate' | 'back' | 'registerSubject' | 'subjectsChanged'
  >;
  /** 缺省用页面的偏好存储；给 null 只在内存里记 */
  readonly storage?: PrefStorage | null;
}

/**
 * 设置页的分区、子页与深链入口。设置地点的主体是此刻的分区名或子页名：后退、前进回到一条记录时按它还原，
 * 离开时按页面此刻的样子改写。启动时读一次分区的存档，之后换分区即时生效并写回
 */
export function startSettingsNav(store: Store, deps: SettingsNavDeps): SettingsNavService {
  const { history, storage } = deps;
  pref.load(store, storage);
  const landing = atom(false);
  const spot = atom<MessageKey | null>(null);
  const subpage = atom<SettingsSubpage | null>(null);

  function show(target: string | undefined): void {
    const page = choice(SETTINGS_SUBPAGES, target) ?? null;
    const section = page ? SUBPAGE_SECTION : choice(SETTINGS_SECTIONS, target);
    if (section && section !== store.get(pref.atom)) pref.set(store, section, storage);
    if (page !== store.get(subpage)) store.set(subpage, page);
  }

  const offSubject = history.registerSubject('settings', {
    // 从别处进设置页不带子页：子页只在设置页上时算数
    current: () =>
      (store.get(historyAtom).place.id === 'settings' && store.get(subpage)) ||
      store.get(pref.atom),
    exists: (subject) =>
      choice(SETTINGS_SECTIONS, subject) !== undefined ||
      choice(SETTINGS_SUBPAGES, subject) !== undefined,
  });
  const follow = () => {
    const { place } = store.get(historyAtom);
    if (place.id === 'settings') show(place.subject);
  };
  const offHistory = store.sub(historyAtom, follow);
  follow();

  return {
    section: pref.atom,
    subpage,
    landing,
    spot,
    select(section) {
      pref.set(store, section, storage);
      store.set(subpage, null);
      history.subjectsChanged();
    },
    enter(page) {
      history.navigate({ id: 'settings', subject: page });
      show(page);
    },
    up() {
      const section = store.get(pref.atom);
      const { previous } = store.get(historyAtom);
      if (previous?.id === 'settings' && previous.subject === section) {
        history.back();
        return;
      }
      history.navigate({ id: 'settings', subject: section });
      show(section);
    },
    open(target, card) {
      store.set(spot, card ?? null);
      store.set(landing, true);
      history.navigate({ id: 'settings', subject: target });
      show(target);
    },
    landed() {
      store.set(landing, false);
    },
    dispose() {
      offHistory();
      offSubject();
    },
  };
}

export const settingsNavKey = serviceKey<SettingsNavService>('settingsNav');
