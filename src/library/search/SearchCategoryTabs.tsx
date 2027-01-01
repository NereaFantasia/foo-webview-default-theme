import {
  MenuButton,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import type { RefCallback } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { Menu } from '../../motion/Surfaces.tsx';
import { SegmentedTabs } from '../../kit/SegmentedTabs.tsx';
import { MENU_SURFACE_MOTION } from '../../motion/MenuMotion.tsx';
import { CURVE, durationVar } from '../../motion/timing.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { OnlineCategory } from './online/onlineSearch.ts';
import { onlineCategoryLabel } from './online/onlineCategories.ts';

/** 检索分类选项定义 */
export interface CategoryOption<C extends string> {
  readonly value: C;
  readonly label: string;
  /** 选不上的原因；给了时变淡，悬停写原因 */
  readonly unavailable?: string;
  /** 写在名字后面的个数，灰色小字；为 0 时不写，名字变淡 */
  readonly count?: number;
}

const useStyles = makeStyles({
  // 按内容占宽，不被同一行的命令压窄：命令收不收文字按这里量到的宽度定
  hold: { flex: 'none' },
  // 文字按钮缺省最窄 96 并居中，短名称会离左缘很远；下拉按内容占宽，再抵消内边距，文字与页标题左对齐
  picker: { minWidth: 0, marginInlineStart: `calc(-1 * ${tokens.spacingHorizontalM})` },
  count: {
    marginInlineStart: tokens.spacingHorizontalSNudge,
    color: tokens.colorNeutralForeground3,
    fontWeight: tokens.fontWeightRegular,
    fontSize: tokens.fontSizeBase200,
    fontVariantNumeric: 'tabular-nums',
    // 个数读到才挂上，淡入
    animationName: { from: { opacity: 0 } },
    animationDuration: durationVar('faster'),
    animationTimingFunction: CURVE.linear.css,
  },
});

/** 分类页签，搜索结果页、收藏页与批量补全专辑信息共用：放得下时是分段胶囊，`narrow` 时收成写着当前分类的下拉 */
export function CategoryTabs<C extends string>({
  category,
  options,
  narrow,
  label,
  measure,
  onChoose,
}: {
  readonly category: C;
  readonly options: readonly CategoryOption<C>[];
  readonly narrow: boolean;
  /** 分类组无障碍标签，兼作窄屏按钮文案上下文 */
  readonly label: string;
  /** 挂在页签的外层上，量它占多宽；收成下拉时不挂 */
  readonly measure?: RefCallback<HTMLElement>;
  onChoose(category: C): void;
}) {
  const controls = useViewControlStyles();
  const styles = useStyles();
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const format = new Intl.NumberFormat(locale);
  const counted = (option: CategoryOption<C>) =>
    option.count ? (
      <span className={styles.count} aria-hidden>
        {format.format(option.count)}
      </span>
    ) : null;
  const current = options.find((option) => option.value === category);
  const choose = (value: unknown) => {
    const next = options.find((option) => option.value === value);
    if (next && !next.unavailable) onChoose(next.value);
  };
  if (narrow)
    return (
      <Menu
        surfaceMotion={MENU_SURFACE_MOTION}
        checkedValues={{ category: [category] }}
        onCheckedValueChange={(_, data) => {
          const next = options.find((option) => data.checkedItems.includes(option.value));
          if (next) choose(next.value);
        }}
      >
        <MenuTrigger disableButtonEnhancement>
          <MenuButton
            appearance="subtle"
            className={mergeClasses(controls.icon, styles.picker)}
            aria-label={`${label}: ${current?.label ?? ''}`}
            data-search-category={category}
          >
            {current?.label}
            {current ? counted(current) : null}
          </MenuButton>
        </MenuTrigger>
        <MenuSurface>
          <MenuList aria-label={label}>
            {options.map((option) => {
              const item = (
                <MenuItemRadio
                  key={option.value}
                  name="category"
                  value={option.value}
                  disabled={!!option.unavailable}
                >
                  {option.label}
                  {counted(option)}
                </MenuItemRadio>
              );
              return option.unavailable ? (
                <Tooltip key={option.value} content={option.unavailable} relationship="description">
                  {item}
                </Tooltip>
              ) : (
                item
              );
            })}
          </MenuList>
        </MenuSurface>
      </Menu>
    );
  return (
    <div ref={measure} className={styles.hold}>
      <SegmentedTabs
        size="medium"
        label={label}
        value={category}
        options={options.map((option) => ({
          value: option.value,
          label: (
            <>
              {option.label}
              {counted(option)}
            </>
          ),
          description: option.count ? format.format(option.count) : undefined,
          muted: option.count === 0,
          unavailable: option.unavailable,
        }))}
        onChange={choose}
      />
    </div>
  );
}

/** 搜索结果页的分类页签。`videos` 时下面是曲目本身为视频的平台的结果，曲目与歌单两类按视频命名 */
export function SearchCategoryTabs({
  category,
  categories,
  narrow,
  videos = false,
  unavailable = {},
  counts = {},
  measure,
  onChoose,
}: {
  readonly category: OnlineCategory;
  /** 列哪几类：只看媒体库时没有歌单与 MV */
  readonly categories: readonly OnlineCategory[];
  readonly narrow: boolean;
  readonly videos?: boolean;
  /** 所选在线来源搜不了的分类与原因 */
  readonly unavailable?: Readonly<Partial<Record<OnlineCategory, string>>>;
  /** 各类在所看来源里的个数；不知道的不给 */
  readonly counts?: Readonly<Partial<Record<OnlineCategory, number>>>;
  readonly measure?: RefCallback<HTMLElement>;
  onChoose(category: OnlineCategory): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <CategoryTabs
      category={category}
      options={categories.map((value) => {
        const reason = unavailable[value];
        const count = counts[value];
        return {
          value,
          label: t(onlineCategoryLabel(value, videos)),
          ...(reason ? { unavailable: reason } : {}),
          ...(count === undefined ? {} : { count }),
        };
      })}
      narrow={narrow}
      label={t('place.search')}
      {...(measure ? { measure } : {})}
      onChoose={onChoose}
    />
  );
}
