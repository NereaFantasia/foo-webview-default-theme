import { makeStyles } from '@fluentui/react-components';
import {
  ArrowSync20Regular,
  Globe20Regular,
  Headphones20Regular,
  Info20Regular,
  Keyboard20Regular,
  MusicNote220Regular,
  PictureInPicture20Regular,
  PaintBrush20Regular,
  PlayCircle20Regular,
  Settings20Regular,
  FullScreenMaximize20Regular,
  Video20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type RefCallback,
} from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { createSnapshotSlot } from '../nav/navHistory.ts';
import { finite } from '../kit/jsonRead.ts';
import { recordOf } from '../kit/localPref.ts';
import { useElementWidth } from '../kit/useElementWidth.ts';
import { useService } from '../kit/useService.ts';
import { usePageSnapshot } from '../nav/usePageSnapshot.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { FindBox } from '../kit/FindBox.tsx';
import { useViewSwitch } from '../motion/useViewSwitch.ts';
import { appleMusicKey } from '../playback/appleMusic.ts';
import { musicSourcesAtom } from '../playback/musicStatus.ts';
import { AboutSection } from './AboutSection.tsx';
import { AppearanceSection } from './AppearanceSection.tsx';
import { ExpanderRegistryContext, createExpanderRegistry } from './expanderMemory.ts';
import { GeneralSection } from './GeneralSection.tsx';
import { MiniPlayerSection } from './MiniPlayerSection.tsx';
import { PlaybackSection } from './PlaybackSection.tsx';
import { AppleMusicCard } from './AppleMusicCard.tsx';
import { MusicComponentsCard } from './MusicComponentsCard.tsx';
import { OnlineMusicSection } from './OnlineMusicSection.tsx';
import { SettingsGroup, groupTitleId } from './SettingsGroup.tsx';
import { SettingsNav } from './SettingsNav.tsx';
import styles from './SettingsPage.module.css';
import { SettingsResults } from './SettingsResults.tsx';
import {
  SETTINGS_SUBPAGE_LABELS,
  SETTINGS_SUBPAGES,
  sectionOf,
  settingsNavKey,
  type SettingsSection,
} from './settingsNav.ts';
import { SETTINGS_INDEX } from './settingsIndex.ts';
import { searchSettings, type SettingsHit } from './settingsSearch.ts';
import { useRevealSetting } from './useRevealSetting.ts';
import { ShortcutsSection } from './ShortcutsSection.tsx';
import { useFocusReturn } from './useFocusReturn.ts';
import {
  CARD_FIELD_MIN_WIDTH,
  PAGE_NAV_MIN_WIDTH,
  SettingsLayoutContext,
} from './useSettingsLayout.ts';
import { OnlineSettingsContext } from './onlineSettingsContext.ts';
import { LyricsSettingsContext } from './lyricsSettingsContext.ts';
import { ImmersiveSettingsContext } from './immersiveSettingsContext.ts';
import { UpdateSettingsContext } from './updateSettingsContext.ts';
import { VideoSettingsContext } from './videoSettingsContext.ts';

function ImmersiveSection() {
  return useContext(ImmersiveSettingsContext);
}

function OnlineSection() {
  return useContext(OnlineSettingsContext);
}

function LyricsSection() {
  return useContext(LyricsSettingsContext);
}

function VideoSection() {
  return useContext(VideoSettingsContext);
}

function UpdateSection() {
  return useContext(UpdateSettingsContext);
}

/** 查找框与目录项、侧边栏的搜索框同高 */
const useStyles = makeStyles({ find: { width: '100%', minWidth: 0, height: '36px' } });

interface GroupSpec {
  readonly id: SettingsSection;
  readonly label: MessageKey;
  readonly icon: ReactElement;
  readonly content: ReactElement;
}

/** 各区在目录里的先后（与 `SETTINGS_SECTIONS` 一致）。加一区设置就在这里加一行 */
const GROUPS: readonly GroupSpec[] = [
  {
    id: 'general',
    label: 'settings.groupGeneral',
    icon: <Settings20Regular />,
    content: <GeneralSection />,
  },
  {
    id: 'appearance',
    label: 'settings.groupAppearance',
    icon: <PaintBrush20Regular />,
    content: <AppearanceSection />,
  },
  {
    id: 'playback',
    label: 'settings.groupPlayback',
    icon: <PlayCircle20Regular />,
    content: <PlaybackSection />,
  },
  {
    id: 'immersive',
    label: 'settings.groupImmersive',
    icon: <FullScreenMaximize20Regular />,
    content: <ImmersiveSection />,
  },
  {
    id: 'mini',
    label: 'player.miniPlayer',
    icon: <PictureInPicture20Regular />,
    content: <MiniPlayerSection />,
  },
  {
    id: 'lyrics',
    label: 'lyrics.region',
    icon: <MusicNote220Regular />,
    content: <LyricsSection />,
  },
  {
    id: 'video',
    label: 'place.video',
    icon: <Video20Regular />,
    content: <VideoSection />,
  },
  {
    id: 'music',
    label: 'place.online',
    icon: <Headphones20Regular />,
    content: <OnlineMusicSection />,
  },
  {
    id: 'online',
    label: 'biography.groupOnline',
    icon: <Globe20Regular />,
    content: <OnlineSection />,
  },
  {
    id: 'shortcuts',
    label: 'settings.groupShortcuts',
    icon: <Keyboard20Regular />,
    content: <ShortcutsSection />,
  },
  {
    id: 'update',
    label: 'settings.groupUpdate',
    icon: <ArrowSync20Regular />,
    content: <UpdateSection />,
  },
  { id: 'about', label: 'settings.groupAbout', icon: <Info20Regular />, content: <AboutSection /> },
];

/**
 * 回到这条历史记录时交还的滚动位置与各张展开卡的开合；分区与子页由记录的主体交还
 * 开合只随历史记录走，新进设置页仍是各卡自己的缺省
 */
const SCROLL_SLOT = createSnapshotSlot<{
  readonly top: number;
  readonly open: Readonly<Record<string, boolean>>;
}>({
  name: 'settings',
  codec: {
    encode: (saved) => saved,
    decode(value) {
      const { top, open } = recordOf(value);
      const scroll = finite(top);
      if (scroll === undefined) return undefined;
      const flags = Object.entries(recordOf(open)).filter(
        (item): item is [string, boolean] => typeof item[1] === 'boolean',
      );
      return { top: scroll, open: Object.fromEntries(flags) };
    },
  },
});

/**
 * 量一个元素的宽：挂上那一刻先量一次，画出来的第一帧就是对的排法，之后跟着它变
 * 元素没有内边距，量到的就是能排版的宽
 */
function useWidth<E extends HTMLElement>(): [number | null, RefCallback<E>] {
  const [width, setWidth] = useState<number | null>(null);
  const measured = useRef<E | null>(null);
  const publish = useCallback((next: number) => {
    if (next > 0) setWidth(next);
  }, []);
  const observe = useElementWidth<E>(publish);
  const ref = useCallback<RefCallback<E>>(
    (element) => {
      measured.current = element;
      if (!element) return;
      publish(element.clientWidth);
      return observe(element);
    },
    [observe, publish],
  );
  // 目录切成分区名会改变卡列宽度，绘制前补量；隐藏页面的零宽不作为布局依据
  useLayoutEffect(() => {
    if (measured.current) publish(measured.current.clientWidth);
  });
  return [width, ref];
}

/**
 * 设置页：左边是分区目录，右边是当前分区的设置卡，一列自己滚动；分区名是卡列顶上的大标题。
 * 页面窄时目录收成页顶的分区名，点开选分区。排法只看设置页自己分到的宽度，不看窗口。
 * 查找框里有字时，卡列换成查找结果；打开一项就切到它所在的分区或子页，展开所在的卡并滚动到它。
 * 改动即时生效并保存，页面上没有确定键
 */
export function SettingsPage() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const classes = useStyles();
  const nav = useService(settingsNavKey);
  const chosen = useAtomValueRawSync(nav.section);
  const subpage = useAtomValueRawSync(nav.subpage);
  const sources = useAtomValueRawSync(musicSourcesAtom);
  const appleInstalled = useAtomValueRawSync(useService(appleMusicKey).installed);
  // 没有在线音乐的来源时，「在线音乐」里只有模块的下载。Apple Music 不算来源，只装了它时另有它的账号
  const groups = useMemo(
    () =>
      sources
        ? GROUPS
        : GROUPS.map((group) =>
            group.id === 'music'
              ? {
                  ...group,
                  content: (
                    <>
                      {appleInstalled && <AppleMusicCard />}
                      <MusicComponentsCard waiting />
                    </>
                  ),
                }
              : group,
          ),
    [sources, appleInstalled],
  );
  const active = groups.find((group) => group.id === chosen) ?? groups[0];
  const section = active?.id ?? chosen;
  const landing = useAtomValueRawSync(nav.landing);
  const [pageWidth, page] = useWidth<HTMLElement>();
  const [columnWidth, column] = useWidth<HTMLDivElement>();
  const narrow = pageWidth !== null && pageWidth < PAGE_NAV_MIN_WIDTH;
  const compact = columnWidth !== null && columnWidth < CARD_FIELD_MIN_WIDTH;
  const layout = useMemo(() => ({ compact }), [compact]);
  // 目录与卡列都在这一层里，页面上能接焦点的都在它下面
  const body = useRef<HTMLDivElement>(null);
  useFocusReturn(body);

  const scroller = useRef<HTMLDivElement>(null);
  const motion = useRef<HTMLDivElement | null>(null);
  const columnRef = useCallback<RefCallback<HTMLDivElement>>(
    (element) => {
      motion.current = element;
      return column(element);
    },
    [column],
  );
  const [expanders] = useState(createExpanderRegistry);
  const here = subpage ?? section;
  // 查找词跟着输入时所在的分区或子页：后退、前进到另一处，或从别处指定了去处时，不再显示结果
  const [search, setSearch] = useState({ text: '', at: here });
  const query = landing || search.at !== here ? '' : search.text;
  const searching = query.trim() !== '';
  const hits = useMemo(
    () =>
      searchSettings(query, t, GROUPS).filter(
        ({ entry }) =>
          sources ||
          entry.page !== 'music' ||
          entry.title === 'place.online' ||
          entry.title === 'online.components',
      ),
    [query, t, sources],
  );
  const beforeSearch = useRef(0);
  const reveal = useRevealSetting(motion, scroller);

  // 换分区、进出子页、开始与结束查找都回到顶。写在还原滚动之前：后退、前进时页面与位置同时到，位置要盖过这一次回顶
  const view = searching ? 'search' : here;
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [view]);
  useViewSwitch(motion, view);
  // 展开卡开合到位之后再落滚动位置：折叠着的卡列矮，先落会被夹短。每次还原换一个新对象，同一个 top 也会重落
  const [scrollTo, setScrollTo] = useState<{ readonly top: number } | null>(null);
  useLayoutEffect(() => {
    if (scrollTo && scroller.current) scroller.current.scrollTop = scrollTo.top;
  }, [scrollTo]);

  // 从别处进来并指定了分区或子页：焦点放到页标题上，读屏从这里读起。指定了一项设置时展开它所在的卡，焦点放到这一项上
  const spot = useAtomValueRawSync(nav.spot);
  useEffect(() => {
    if (!landing) return;
    const title = groupTitleId(section);
    if (spot) {
      const entry = SETTINGS_INDEX.find((item) => item.page === here && item.title === spot);
      const card = t(entry?.card ?? spot);
      expanders.restore({ ...expanders.capture(), [`${section}/${card}`]: true });
      reveal({ spots: (entry?.spots ?? [spot]).map((key) => t(key)), card, fallback: title });
    } else document.getElementById(title)?.focus({ preventScroll: true });
    setSearch({ text: '', at: here });
    nav.landed();
  }, [landing, spot, section, here, nav, expanders, reveal, t]);

  usePageSnapshot(
    SCROLL_SLOT,
    {
      capture: () => ({
        top: searching ? beforeSearch.current : (scroller.current?.scrollTop ?? 0),
        open: expanders.capture(),
      }),
      restore: ({ top, open }) => {
        expanders.restore(open);
        setScrollTo({ top });
      },
    },
    true,
  );

  const items = groups.map((group) => ({ id: group.id, label: t(group.label), icon: group.icon }));
  const find = (text: string) => {
    const next = text.trim() !== '';
    if (next && !searching) beforeSearch.current = scroller.current?.scrollTop ?? 0;
    if (!next && searching) reveal({ top: beforeSearch.current });
    setSearch({ text, at: here });
  };
  const select = (id: string) => {
    const next = groups.find((group) => group.id === id);
    if (!next) return;
    setSearch({ text: '', at: next.id });
    nav.select(next.id);
  };
  const openHit = ({ entry }: SettingsHit) => {
    const { page: target, card } = entry;
    if (card) {
      const key = `${sectionOf(target)}/${t(card)}`;
      expanders.restore({ ...expanders.capture(), [key]: true });
    }
    setSearch({ text: '', at: target });
    const nextSubpage = SETTINGS_SUBPAGES.find((id) => id === target);
    if (!nextSubpage) nav.select(sectionOf(target));
    else if (nextSubpage !== subpage) nav.enter(nextSubpage);
    reveal({
      spots: entry.spots.map((key) => t(key)),
      card: card && t(card),
      fallback: groupTitleId(sectionOf(target)),
    });
  };
  const findKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!searching || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') find('');
    else if (event.key === 'Enter' && hits[0]) openHit(hits[0]);
    else if (event.key === 'ArrowDown') {
      motion.current?.querySelector<HTMLElement>('[data-settings-results] button')?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <section
      ref={page}
      className={styles.root}
      aria-label={t('place.settings')}
      data-page="settings"
    >
      <h1 className={styles.hidden}>{t('place.settings')}</h1>
      <div className={styles.hidden} role="status">
        {hits.length > 0 &&
          t(plural(hits.length, 'settings.findCountOne', 'settings.findCount'), {
            count: hits.length,
          })}
      </div>
      <div ref={body} className={narrow ? `${styles.body} ${styles.narrow}` : styles.body}>
        <div className={styles.nav}>
          <div className={styles.find} data-settings-find>
            <FindBox
              className={classes.find}
              label={t('settings.find')}
              value={query}
              onText={find}
              onKeyDown={findKeys}
            />
          </div>
          <SettingsNav
            items={items}
            current={searching && !narrow ? '' : section}
            narrow={narrow}
            onSelect={select}
          />
        </div>
        <div ref={scroller} className={styles.scroller} data-settings-scroller>
          <SettingsLayoutContext value={layout}>
            <ExpanderRegistryContext value={expanders}>
              <div ref={columnRef} className={styles.column}>
                {searching && (
                  <SettingsResults hits={hits} sections={groups} narrow={narrow} onOpen={openHit} />
                )}
                {active && !searching && (
                  <SettingsGroup
                    key={active.id}
                    group={active.id}
                    title={subpage ? t(SETTINGS_SUBPAGE_LABELS[subpage]) : t(active.label)}
                    parent={subpage ? { label: t(active.label), onSelect: nav.up } : undefined}
                    titleHidden={narrow && !subpage}
                  >
                    {active.content}
                  </SettingsGroup>
                )}
              </div>
            </ExpanderRegistryContext>
          </SettingsLayoutContext>
        </div>
      </div>
    </section>
  );
}
