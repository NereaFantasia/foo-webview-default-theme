import {
  Button,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  mergeClasses,
  Title2,
  ToggleButton,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowDownload16Regular,
  ArrowDownload20Regular,
  ArrowShuffle20Regular,
  ChevronDown16Regular,
  ChevronRight20Regular,
  CloudArrowUp20Regular,
  Dismiss20Regular,
  HeartBroken20Regular,
  List16Regular,
  Mic16Regular,
  MoreHorizontal20Regular,
  MusicNote216Regular,
  Next20Regular,
  Play20Filled,
  Play20Regular,
  Star20Filled,
  Star20Regular,
  Subtract20Regular,
  TextBulletListAdd20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, type ReactElement, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { AlbumIcon16 } from '../../kit/albumIcons.ts';
import { useChangeFade } from '../../motion/useChangeFade.ts';
import type { FavoriteTab } from '../../nav/places.ts';
import { playNextBlockedAtom } from '../../playback/playSequence.ts';
import { CommandBar, useCommandButtonStyles, type CommandBarTier } from '../../kit/CommandBar.tsx';
import { SortMenu, type SortOption } from '../../kit/SortMenu.tsx';
import type { FavoriteKind } from '../../server/musicFavorites.ts';
import { FindBox } from '../../kit/FindBox.tsx';
import { ViewPanel } from '../../kit/ViewPanel.tsx';
import { MENU_SURFACE_MOTION } from '../../motion/MenuMotion.tsx';
import { Menu } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { STAR_GOLD } from '../../track/FavoriteGlyph.tsx';
import { TileSizeSection } from '../albums/TileSizeSection.tsx';
import { CategoryTabs } from '../search/SearchCategoryTabs.tsx';
import { useTabsTier } from '../search/useTabsTier.ts';
import styles from './FavoritesHeader.module.css';
import { TAB_KINDS, TAB_LABELS, type FavoriteCategory } from './favoritesText.ts';
import { SyncBar } from './SyncBar.tsx';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';

/** 查找框、排序与视图的宽度，像素：排序与视图带文字、只留图标 */
const TOOLS_WIDTH = { labelled: 410, icons: 190 };

/** 分类菜单里的图标，与侧边栏同名各项一致 */
const CATEGORY_ICONS = {
  tracks: <MusicNote216Regular />,
  albums: <AlbumIcon16 />,
  artists: <Mic16Regular />,
  playlists: <List16Regular />,
} as const satisfies Record<FavoriteCategory, ReactElement>;

/** 只看一部分的开关：键带图标与文字，窄时只留图标 */
export interface FavoritesToggle {
  readonly on: boolean;
  toggle(): void;
}

/** 曲目表里选中两首以上时的选区操作 */
export interface FavoritesSelection {
  readonly count: number;
  onPlay(): void;
  onNext(): void;
  onEnqueue(): void;
  /** 所选里没有能下载的曲目时不给 */
  onDownload?(): void;
  /** 不给时不出「取消收藏所选」 */
  onUnfavorite?(): void;
  /** 取消键的名字；缺省是「取消收藏所选」 */
  readonly unfavoriteLabel?: string;
  /** 从 Apple 账号的资料库删除所选；不给时不出 */
  onRemoveFromLibrary?(): void;
  /** 本地收藏的所选再收进平台账号；`label` 带平台名。不给时不出 */
  readonly saveToAccount?: { readonly label: string; run(): void };
  onClear(): void;
}

export interface FavoritesHeaderProps {
  readonly tier: CommandBarTier;
  readonly tab: FavoriteTab;
  /** 能看哪几类：账号收藏只有那一家能读的种类。有资料库首页的来源不出页签，见 `CategoryTitle` */
  readonly tabs: readonly FavoriteTab[];
  onTab(tab: FavoriteTab): void;
  /** 各类的总数；没有的那一类不写个数 */
  readonly counts: Readonly<Partial<Record<FavoriteKind, number>>>;
  /** 标题后面的来源菜单；不给时只有标题 */
  readonly source?: ReactNode;
  /** 账号收藏正在后台同步：标题行下面出进度条 */
  readonly syncing: boolean;
  readonly query: string;
  /** 查找框的提示文字 */
  readonly findLabel: string;
  onQuery(query: string): void;
  /** 排序：字段选项、当前字段与方向 */
  readonly sortOptions: readonly SortOption<string>[];
  readonly sortField: string;
  readonly descending: boolean;
  onSort(field: string): void;
  onDescending(descending: boolean): void;
  /** 只看喜爱的、只看已下载的；不给时不出 */
  readonly onlyFavorites?: FavoritesToggle;
  readonly onlyDownloaded?: FavoritesToggle;
  /** 播放全部、随机、加入队列作用于曲目页签里此刻显示的全部曲目；没有曲目时置灰 */
  readonly playable: boolean;
  onPlayAll(): void;
  onShuffle(): void;
  onQueueAll(): void;
  /** 下载曲目页签里此刻显示的全部曲目；不在曲目页签或没有能下载的曲目时不给 */
  onDownloadAll?(): void;
  readonly selection: FavoritesSelection | null;
}

/**
 * 资料库里一类的标题，写成「收藏 › 歌曲」：点前半回资料库首页，点后半打开菜单换到别的一类
 */
function CategoryTitle({
  tab,
  tabs,
  counts,
  onTab,
}: Pick<FavoritesHeaderProps, 'tabs' | 'counts' | 'onTab'> & { readonly tab: FavoriteCategory }) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const countOf = (value: FavoriteCategory) => {
    const count = counts[TAB_KINDS[value]];
    return count === undefined ? undefined : new Intl.NumberFormat(locale).format(count);
  };
  const figure = useRef<HTMLSpanElement>(null);
  useChangeFade(figure, countOf(tab) ?? null);
  return (
    <span className={styles.crumbs}>
      <button type="button" className={styles.parent} onClick={() => onTab('overview')}>
        {t('place.favorites')}
      </button>
      <ChevronRight20Regular className={styles.separator} aria-hidden />
      <Menu
        surfaceMotion={MENU_SURFACE_MOTION}
        checkedValues={{ category: [tab] }}
        onCheckedValueChange={(_, data) => {
          const next = tabs.find((value) => data.checkedItems.includes(value));
          if (next) onTab(next);
        }}
      >
        <MenuTrigger disableButtonEnhancement>
          <button type="button" className={styles.category} data-favorites-category={tab}>
            {t(TAB_LABELS[tab])}
            <span ref={figure} className={styles.count}>
              {countOf(tab)}
            </span>
            <ChevronDown16Regular aria-hidden />
          </button>
        </MenuTrigger>
        <MenuSurface>
          <MenuList aria-label={t('favorites.tabs')}>
            {tabs.map(
              (value) =>
                value !== 'overview' && (
                  <MenuItemRadio
                    key={value}
                    name="category"
                    value={value}
                    icon={CATEGORY_ICONS[value]}
                    secondaryContent={countOf(value)}
                  >
                    {t(TAB_LABELS[value])}
                  </MenuItemRadio>
                ),
            )}
          </MenuList>
        </MenuSurface>
      </Menu>
    </span>
  );
}

/**
 * 收藏页页头：标题行左边是标题，右边是播放全部、随机、加入队列与更多；下面一行页签在左（页签名后写各类的个数）、
 * 命令栏占余宽，命令栏左边查找，右边排序；专辑与歌单两类再有视图，调封面大小。曲目表选中两首以上时，命令栏左半
 * 换成选区操作。有资料库首页的来源不出页签：首页只有标题行，各类的标题见 `CategoryTitle`，命令栏占整行
 */
export function FavoritesHeader(props: FavoritesHeaderProps) {
  const { tier, tab, counts, selection } = props;
  const t = useAtomValueRawSync(translateAtom);
  const playNextBlocked = useAtomValueRawSync(playNextBlockedAtom);
  const controls = useViewControlStyles();
  const commands = useCommandButtonStyles();
  const narrow = tier === 'narrow';
  const paged = props.tabs.includes('overview');
  const measured = useTabsTier(TOOLS_WIDTH);
  const toolsTier = paged ? tier : measured.tier;
  const labelled = toolsTier === 'wide';
  const only = (label: string, icon: ReactElement, { on, toggle }: FavoritesToggle) => (
    <Tooltip content={label} relationship="label">
      <ToggleButton
        appearance="subtle"
        className={mergeClasses(controls.icon, labelled && commands.labelled)}
        icon={icon}
        checked={on}
        onClick={toggle}
      >
        {labelled ? label : undefined}
      </ToggleButton>
    </Tooltip>
  );
  const { onlyFavorites, onlyDownloaded } = props;
  const box = (
    <FindBox
      className={styles.search}
      value={props.query}
      label={props.findLabel}
      onText={props.onQuery}
      data-favorites-find
    />
  );
  const selectionCommands: readonly (readonly [string, ReactElement, () => void])[] = selection
    ? [
        [t('context.playSelected'), <Play20Regular key="play" />, selection.onPlay],
        [t('album.playNext'), <Next20Regular key="next" />, selection.onNext],
        [t('album.enqueue'), <TextBulletListAdd20Regular key="queue" />, selection.onEnqueue],
        ...(selection.onDownload
          ? ([
              [
                t('download.selected'),
                <ArrowDownload20Regular key="download" />,
                selection.onDownload,
              ],
            ] as const)
          : []),
        ...(selection.onUnfavorite
          ? ([
              [
                selection.unfavoriteLabel ?? t('favorite.removeSelected'),
                <HeartBroken20Regular key="remove" />,
                selection.onUnfavorite,
              ],
            ] as const)
          : []),
        ...(selection.onRemoveFromLibrary
          ? ([
              [
                t('appleLibrary.remove'),
                <Subtract20Regular key="library" />,
                selection.onRemoveFromLibrary,
              ],
            ] as const)
          : []),
        ...(selection.saveToAccount
          ? ([
              [
                selection.saveToAccount.label,
                <CloudArrowUp20Regular key="account" />,
                selection.saveToAccount.run,
              ],
            ] as const)
          : []),
      ]
    : [];
  const bar = selection ? (
    <div className={styles.selection} data-selection-bar>
      <Tooltip content={t('favorites.clearSelection')} relationship="label">
        <Button
          appearance="subtle"
          className={controls.icon}
          icon={<Dismiss20Regular />}
          aria-label={t('favorites.clearSelection')}
          onClick={selection.onClear}
        />
      </Tooltip>
      <span className={styles.selected}>{t('favorites.selected', { count: selection.count })}</span>
      {selectionCommands.map(([label, icon, run]) => {
        const blocked = run === selection.onNext && playNextBlocked;
        return (
          <Tooltip
            key={label}
            content={blocked ? t('context.playNextShuffled') : label}
            relationship={blocked ? 'description' : 'label'}
          >
            <Button
              appearance="subtle"
              className={controls.icon}
              icon={icon}
              aria-label={label}
              disabledFocusable={blocked}
              onClick={run}
            />
          </Tooltip>
        );
      })}
    </div>
  ) : undefined;
  return (
    <header className={styles.root} data-tier={tier}>
      <div className={styles.titleRow}>
        <div className={styles.titles}>
          <Title2 as="h1" className={styles.title}>
            {paged && tab !== 'overview' ? (
              <CategoryTitle tab={tab} tabs={props.tabs} counts={counts} onTab={props.onTab} />
            ) : (
              t('place.favorites')
            )}
          </Title2>
          {props.source}
        </div>
        <div className={styles.actions}>
          <Tooltip content={t('album.playAll')} relationship="label">
            <PrimaryPlayButton
              raised
              shape="circular"
              icon={<Play20Filled />}
              disabled={!props.playable}
              onClick={props.onPlayAll}
              data-favorites-play-all
            >
              {narrow ? undefined : t('album.playAll')}
            </PrimaryPlayButton>
          </Tooltip>
          <Tooltip content={t('album.shuffleAll')} relationship="label">
            <Button
              appearance="subtle"
              className={controls.icon}
              icon={<ArrowShuffle20Regular />}
              aria-label={t('album.shuffleAll')}
              disabled={!props.playable}
              onClick={props.onShuffle}
            />
          </Tooltip>
          <Tooltip content={t('album.enqueue')} relationship="label">
            <Button
              appearance="subtle"
              className={controls.icon}
              icon={<TextBulletListAdd20Regular />}
              aria-label={t('album.enqueue')}
              disabled={!props.playable}
              onClick={props.onQueueAll}
            />
          </Tooltip>
          {props.onDownloadAll && (
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Tooltip content={t('common.more')} relationship="label">
                  <Button
                    appearance="subtle"
                    className={controls.icon}
                    icon={<MoreHorizontal20Regular />}
                    data-favorites-more
                  />
                </Tooltip>
              </MenuTrigger>
              <MenuSurface>
                <MenuList>
                  <MenuItem icon={<ArrowDownload16Regular />} onClick={props.onDownloadAll}>
                    {t('download.all')}
                  </MenuItem>
                </MenuList>
              </MenuSurface>
            </Menu>
          )}
        </div>
        <SyncBar busy={props.syncing} />
      </div>
      {tab !== 'overview' && (
        <div ref={measured.row} className={styles.toolRow}>
          {!paged && (
            <CategoryTabs
              category={tab}
              options={props.tabs.flatMap((value) => {
                if (value === 'overview') return [];
                // 写的是各类的总数，不随查找变
                const count = counts[TAB_KINDS[value]];
                return [
                  { value, label: t(TAB_LABELS[value]), ...(count === undefined ? {} : { count }) },
                ];
              })}
              narrow={toolsTier === 'narrow'}
              label={t('favorites.tabs')}
              measure={measured.tabs}
              onChoose={props.onTab}
            />
          )}
          <div className={styles.bar}>
            <CommandBar
              tier={toolsTier}
              label={t('favorites.tabs')}
              search={{ box, active: props.query !== '' }}
              find={
                (onlyFavorites || onlyDownloaded) && (
                  <>
                    {onlyFavorites &&
                      only(
                        t('appleFavorite.only'),
                        onlyFavorites.on ? (
                          <Star20Filled primaryFill={STAR_GOLD} />
                        ) : (
                          <Star20Regular />
                        ),
                        onlyFavorites,
                      )}
                    {onlyDownloaded &&
                      only(t('download.saved'), <ArrowDownload20Regular />, onlyDownloaded)}
                  </>
                )
              }
              view={
                <>
                  <SortMenu
                    groups={[{ options: props.sortOptions }]}
                    field={props.sortField}
                    descending={props.descending}
                    onField={props.onSort}
                    onDescending={props.onDescending}
                    tool={{ labelled }}
                  />
                  {(tab === 'albums' || tab === 'playlists') && (
                    <ViewPanel labelled={labelled} form="grid">
                      <TileSizeSection />
                    </ViewPanel>
                  )}
                </>
              }
              selection={bar}
            />
          </div>
        </div>
      )}
    </header>
  );
}
