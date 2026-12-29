import {
  Button,
  makeStyles,
  MenuItemCheckbox,
  MenuList,
  MenuTrigger,
  mergeClasses,
  Rating,
  RatingItem,
  Tag,
  TagGroup,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Checkmark16Regular, ChevronDown12Regular, Copy16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import { Menu } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { ConditionEditor } from '../ConditionEditor.tsx';
import { FACET_LABELS, facetValueLabel } from '../filterLabels.ts';
import { ToggleChips, useToggleChipStyles } from '../PresetChips.tsx';
import { PRESET_LABELS } from '../queryLabels.ts';
import { PLAYCOUNT_GROUP, QUERY_PRESETS, type PresetId } from '../queryPresets.ts';
import { MAX_RATING } from '../ratingLedger.ts';
import { useCopied } from '../syntax/syntaxCopy.ts';
import { conditionKey, conditionLabel } from '../trackConditions.ts';
import type { TrackFacet, TrackFacetOptions, TrackFacetValue } from '../trackFacets.ts';
import type { TrackFilter } from '../trackFilter.ts';
import type { TrackFilterService } from '../trackFilterState.ts';
import { FilterPane, type FilterPaneSection } from './FilterPane.tsx';
import { minRatingCondition, minRatingOf, withRating } from './ratingFilter.ts';
import styles from './TrackFilterPane.module.css';

const STARS = Array.from({ length: MAX_RATING }, (_, at) => at + 1);
/** 一直露在外面的几条，其余收进「更多」；评分的两条由星级与「未评分」表示 */
const QUICK: readonly PresetId[] = ['lossless', 'hiRes', 'frequent'];
const PRESETS = QUERY_PRESETS.filter((preset) => preset.group !== 'rating');

const useStyles = makeStyles({
  more: { width: 'auto', height: 'auto', fontSize: tokens.fontSizeBase200 },
  idle: { '& .fui-RatingItem__unselectedIcon': { color: tokens.colorNeutralForeground3 } },
});

export interface TrackFilterPaneProps {
  readonly filter: TrackFilter;
  readonly service: Pick<
    TrackFilterService,
    'restore' | 'togglePreset' | 'addCondition' | 'removeCondition'
  >;
  /** 整个集合的取值 */
  readonly all: TrackFacetOptions;
  /** 满足其余条件的取值，见 `linkedFacetOptions` */
  readonly options: TrackFacetOptions;
  /** 装没装 foo_playcount；null 是还没探出来，先当装了 */
  readonly playcount: boolean | null;
  readonly onSelect: (facet: TrackFacet, names: ReadonlySet<string>) => void;
  /** 各节从上到下的次序，也是联动收窄的次序；不在里面的节不出 */
  readonly order: readonly TrackFacet[];
  readonly onOrder: (order: readonly TrackFacet[]) => void;
  readonly folded: ReadonlySet<TrackFacet>;
  readonly onFold: (facet: TrackFacet) => void;
  /** 此刻的查询，供复制 */
  readonly query: string;
  /** 栏顶的一行，放在抽屉里时没有 */
  readonly head?: ReactNode;
}

/**
 * 曲目筛选栏：评分与常用条件、流派等四节分面、自定义条件
 * 只显示并改动 `service` 里的筛选；分面的取值与联动由调用方计算
 */
export function TrackFilterPane({
  filter,
  service,
  all,
  options,
  playcount,
  onSelect,
  order,
  onOrder,
  folded,
  onFold,
  query,
  head,
}: TrackFilterPaneProps) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const plural = useAtomValueRawSync(pluralAtom);
  const [copied, copy] = useCopied();
  const numbers = new Intl.NumberFormat();
  const starred = minRatingCondition(filter);
  const conditions = filter.conditions.filter((condition) => condition !== starred);
  const optionOf = (facet: TrackFacet) => (value: TrackFacetValue) => ({
    value: value.name,
    label: value.label ?? facetValueLabel(facet, value.name, t),
    count: value.count,
  });
  const listOf = (facet: TrackFacet): FilterPaneSection => ({
    kind: 'list',
    label: t(FACET_LABELS[facet]),
    options: options[facet].map(optionOf(facet)),
    capacity: all[facet].length,
    selected: filter.facets[facet],
  });
  return (
    <FilterPane
      order={order}
      sections={{
        decade: {
          kind: 'decades',
          label: t(FACET_LABELS.decade),
          all: all.decade.map(optionOf('decade')),
          options: options.decade.map(optionOf('decade')),
          selected: filter.facets.decade,
          countText: (count) =>
            t(plural(count, 'songs.countOne', 'songs.count'), { count: numbers.format(count) }),
        },
        genre: listOf('genre'),
        artist: listOf('artist'),
        album: listOf('album'),
      }}
      folded={folded}
      onOrder={onOrder}
      onFold={onFold}
      onSelect={onSelect}
      head={head}
      before={
        <>
          <RatingRow filter={filter} service={service} />
          <PresetRow filter={filter} service={service} playcount={playcount} />
        </>
      }
      after={
        conditions.length > 0 && (
          <TagGroup
            className={styles.conditions}
            size="small"
            aria-label={t('songs.conditions')}
            onDismiss={(_, data) => service.removeCondition(data.value)}
          >
            {conditions.map((condition) => {
              const label = conditionLabel(condition, t);
              return (
                <Tag
                  key={conditionKey(condition)}
                  className={styles.condition}
                  primaryText={{ className: styles.conditionText }}
                  value={conditionKey(condition)}
                  data-tip={label}
                  appearance="outline"
                  dismissible
                  dismissIcon={{ 'aria-label': t('songs.conditionRemove', { condition: label }) }}
                >
                  {label}
                </Tag>
              );
            })}
          </TagGroup>
        )
      }
      footer={
        <>
          <ConditionEditor playcount={playcount} onAdd={service.addCondition} />
          <Tooltip content={t('songs.copyQuery')} relationship="label">
            <Button
              size="small"
              appearance="subtle"
              className={controls.icon}
              icon={copied ? <Checkmark16Regular /> : <Copy16Regular />}
              onClick={() => copy(query)}
              data-filter-copy-query
            />
          </Tooltip>
        </>
      }
    />
  );
}

type RowProps = Pick<TrackFilterPaneProps, 'filter' | 'service'>;

/** 五颗星选最低评分，再点当前那颗取消；与「未评分」互斥 */
function RatingRow({ filter, service }: RowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const value = minRatingOf(filter);
  const unrated = filter.presets.has('unrated');
  const classes = useStyles();
  const rate = (next: number | 'unrated') => service.restore(withRating(filter, next));
  return (
    <div className={styles.rating}>
      <Tooltip content={t('query.minRating')} relationship="description">
        <Rating
          size="large"
          // 没设最低评分时只是五个入口，不占强调色
          color={value > 0 ? 'brand' : 'neutral'}
          className={value > 0 ? undefined : classes.idle}
          value={value}
          aria-label={t('query.minRating')}
          onChange={(_, data) => rate(data.value)}
          // 已选着的那颗不会再触发 change，只有 click
          onClick={(event) => {
            const { target } = event;
            if (target instanceof HTMLInputElement && Number(target.value) === value) rate(0);
          }}
          data-filter-rating
        >
          {STARS.map((star) => (
            <RatingItem key={star} value={star} />
          ))}
        </Rating>
      </Tooltip>
      <ToggleChips
        label={t('query.unrated')}
        chips={[{ id: 'unrated', label: t('query.unrated'), checked: unrated }]}
        onToggle={() => rate(unrated ? 0 : 'unrated')}
      />
    </div>
  );
}

/** 常用条件：外面露出常用的几条与已经勾上的，不常用的在「更多」里勾 */
function PresetRow({
  filter,
  service,
  playcount,
}: RowProps & Pick<TrackFilterPaneProps, 'playcount'>) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const chip = useToggleChipStyles();
  const classes = useStyles();
  const presets = PRESETS.map((preset) => ({
    id: preset.id,
    label: t(PRESET_LABELS[preset.id]),
    checked: filter.presets.has(preset.id),
    unavailable:
      preset.group === PLAYCOUNT_GROUP && playcount === false
        ? t('query.needsPlaycount')
        : undefined,
  }));
  const quick = presets.filter((preset) => QUICK.includes(preset.id) && !preset.unavailable);
  const shown = presets.filter((preset) => preset.checked || quick.includes(preset));
  // 勾上的仍列在菜单里，菜单开着时可以连着勾几项
  const rest = presets.filter((preset) => !quick.includes(preset));
  const ticked = rest.flatMap((preset) => (preset.checked ? preset.id : []));
  const toggle = (id: string) => {
    const preset = PRESETS.find((one) => one.id === id);
    if (preset) service.togglePreset(preset.id);
  };
  return (
    <div className={styles.presets} data-preset-chips>
      <ToggleChips label={t('query.presets')} chips={shown} onToggle={toggle}>
        {rest.length > 0 && (
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button
                size="small"
                shape="circular"
                appearance="subtle"
                className={mergeClasses(controls.icon, chip.chip)}
                icon={{ className: classes.more, children: <ChevronDown12Regular /> }}
                iconPosition="after"
                data-preset-more
              >
                {t('query.morePresets')}
              </Button>
            </MenuTrigger>
            <MenuSurface>
              <MenuList
                checkedValues={{ preset: ticked }}
                onCheckedValueChange={(_, { checkedItems }) => {
                  for (const { id, checked } of rest)
                    if (checked !== checkedItems.includes(id)) toggle(id);
                }}
              >
                {rest.map((preset) => (
                  <ReasonTooltip key={preset.id} reason={preset.unavailable}>
                    <MenuItemCheckbox
                      name="preset"
                      value={preset.id}
                      disabled={preset.unavailable !== undefined}
                      data-preset={preset.id}
                    >
                      {preset.label}
                    </MenuItemCheckbox>
                  </ReasonTooltip>
                ))}
              </MenuList>
            </MenuSurface>
          </Menu>
        )}
      </ToggleChips>
    </div>
  );
}
