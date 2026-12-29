import {
  makeStyles,
  mergeClasses,
  Nav,
  tokens,
  useArrowNavigationGroup,
} from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { useShellSlots } from '../shellSlots.ts';
import { playlistsAtom } from '../../playback/playlists.ts';
import { historyAtom, historyKey } from '../../nav/navHistory.ts';
import { PANE_ONLY_ATTR } from '../../nav/sidebar/paneFades.ts';
import { PLACE_LABELS, type PlaceId } from '../../nav/places.ts';
import styles from './Sidebar.module.css';
import { SidebarIcon } from '../../nav/sidebar/SidebarIcon.tsx';
import { SidebarItem } from '../../nav/sidebar/SidebarItem.tsx';
import {
  itemKey,
  LIBRARY_ITEMS,
  playlistKey,
  SETTINGS_ITEM,
  sidebarSelectionOf,
  TOP_ITEMS,
  type SidebarEntry,
} from '../../nav/sidebar/sidebarNav.ts';
import { sidebarPrefsAtom, sidebarPrefsKey } from '../../nav/sidebar/sidebarPrefs.ts';
import { SidebarSection } from '../../nav/sidebar/SidebarSection.tsx';
import { useSelectionIndicator } from '../../kit/useSelectionIndicator.ts';
import { useService } from '../../kit/useService.ts';
import { downloadsKey } from '../../track/download/service.ts';
import { useListedEntry } from './useListedEntry.ts';

// 左留白随侧边栏到内容卡的间隔变，各项图标的中线与图标态的图标、标题栏的 ⋯ 同在一条竖线上（见 SidebarRail）
// 右留 4。选中只留浅底，竖条只在强制颜色下显出
const useStyles = makeStyles({
  nav: {
    gap: tokens.spacingVerticalXXS,
    height: '100%',
    minHeight: 0,
    boxSizing: 'border-box',
    padding: `0 ${tokens.spacingHorizontalXS} ${tokens.spacingVerticalS} calc(${tokens.spacingHorizontalMNudge} + var(--sidebar-gap) / 2)`,
    '@media (forced-colors: none)': { '& [data-nav-indicator]': { display: 'none' } },
  },
});

/** 只在展开态里有的部分：换成图标态时淡出，从图标态换回来时淡入（`paneFades.ts`） */
const PANE_ONLY = { [PANE_ONLY_ATTR]: true };

/**
 * 侧边栏：搜索框、首页、资料库、播放列表节，设置钉在底部。直接坐在窗口的材质上，不做卡片。窗口矮得放不下时，
 * 搜索框与设置之间的各项一起滚动，播放列表节至少留出两张列表的高度
 *
 * 点哪一项都是去一个地点，经全局历史切过去；亮哪一项跟着历史的当前地点走，不自己记
 * 搜索框内的方向键归搜索建议，其他位置的上下方向键在各项之间移动焦点。图标态（`SidebarRail`）里两种形态都有的
 * 项摆在同样的高度，换形态时不跳
 *
 * 列出哪些项见 `useListedEntry`
 */
export function Sidebar({
  className,
  omit,
}: {
  readonly className?: string;
  readonly omit?: ReadonlySet<PlaceId>;
}) {
  const slots = useShellSlots();
  const t = useAtomValueRawSync(translateAtom);
  const { place } = useAtomValueRawSync(historyAtom);
  const { sections } = useAtomValueRawSync(sidebarPrefsAtom);
  const { items } = useAtomValueRawSync(playlistsAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const history = useService(historyKey);
  const sidebar = useService(sidebarPrefsKey);
  const remaining = useAtomValueRawSync(useService(downloadsKey).remaining);
  const classes = useStyles();
  const root = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLDivElement>(null);
  const arrows = useArrowNavigationGroup({ axis: 'vertical', memorizeCurrent: true });

  const selection = sidebarSelectionOf(place);
  let selected: string | null = null;
  if (selection?.kind === 'item') selected = itemKey(selection.id);
  else if (selection?.kind === 'playlist') {
    const { subject } = selection;
    // 列表删了就一处都不亮，不挪到别的列表上
    selected = items.some((item) => item.guid === subject) ? playlistKey(subject) : null;
  }
  useSelectionIndicator(root, selected, reduced);

  // 拖着曲目或文件进来时露出播放列表节：侧边栏里只有它接得住，而拖动中滚轮不起作用
  const revealPlaylists = () => middle.current?.scrollTo({ top: middle.current.scrollHeight });

  const listed = useListedEntry(omit);
  const entry = (item: SidebarEntry) => (
    <SidebarItem
      key={item.id}
      value={itemKey(item.id)}
      icon={<SidebarIcon id={item.id} />}
      label={t(PLACE_LABELS[item.place])}
      selected={selected === itemKey(item.id)}
      ready={item.ready}
      large
      {...(item.id === 'downloads' && remaining ? { end: remaining } : {})}
      onSelect={() => history.navigate({ id: item.place })}
    />
  );

  return (
    <Nav
      ref={root}
      role="navigation"
      aria-label={t('sidebar.label')}
      className={mergeClasses(classes.nav, className)}
      selectedValue={selected ?? ''}
      onDragEnter={revealPlaylists}
      {...arrows}
    >
      <div className={styles.search} {...PANE_ONLY}>
        <slots.SidebarSearch />
      </div>
      <div ref={middle} className={styles.middle}>
        <div className={styles.group}>{TOP_ITEMS.filter(listed).map(entry)}</div>
        <SidebarSection
          className={styles.group}
          label={t('sidebar.library')}
          expanded={sections.library}
          onToggle={() => sidebar.toggleSection('library')}
        >
          {LIBRARY_ITEMS.filter(listed).map(entry)}
        </SidebarSection>
        <div
          className={styles.playlists}
          data-expanded={sections.playlists || undefined}
          {...PANE_ONLY}
        >
          <slots.SidebarPlaylists className={styles.fill} selected={selected} />
        </div>
      </div>
      {listed(SETTINGS_ITEM) && <div className={styles.footer}>{entry(SETTINGS_ITEM)}</div>}
    </Nav>
  );
}
