import { Apps16Regular, Library16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import type { Translate } from '../../i18n/translate.ts';
import { PLATFORM_LABELS } from '../../playback/musicPlatforms.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import { SourceMenu, type SourceChoice } from '../SourceMenu.tsx';
import type { OnlineSourceOption } from './online/onlineSources.ts';

/** 结果页看哪里的结果：媒体库加当前平台、只看媒体库，或只看一个平台 */
export type SearchSource = 'all' | 'library' | MusicPlatform;

/** 一个在线来源在来源菜单里的一项，结果页与下拉共用 */
export function platformChoice(
  t: Translate,
  option: OnlineSourceOption,
): SourceChoice<MusicPlatform> {
  const label = t(PLATFORM_LABELS[option.platform]);
  return {
    value: option.platform,
    label,
    mark: <PlatformMark logo={option.logo} />,
    unavailable: option.available ? undefined : t('online.sourceUnavailable', { platform: label }),
  };
}

/** 结果页头的来源菜单。选了平台之后换回「全部来源」，在线一区仍是这个平台 */
export function SearchSourceMenu({
  options,
  selected,
  counts,
  merged,
  onChoose,
}: {
  readonly options: readonly OnlineSourceOption[];
  readonly selected: SearchSource;
  /** 当前分类在各来源的个数；不知道的不写 */
  readonly counts: Readonly<Partial<Record<SearchSource, number | null>>>;
  /** 能不能合看；「搜索时包含在线音乐」关着时没有「全部来源」 */
  readonly merged: boolean;
  onChoose(source: SearchSource): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const choices: readonly SourceChoice<SearchSource>[] = [
    ...(merged
      ? [{ value: 'all', label: t('search.allSources'), mark: <Apps16Regular /> } as const]
      : []),
    {
      value: 'library',
      label: t('online.scopeLibrary'),
      mark: <Library16Regular />,
      count: counts.library ?? null,
    },
    ...options.map((option) => ({
      ...platformChoice(t, option),
      count: counts[option.platform] ?? null,
    })),
  ];
  return (
    <SourceMenu
      choices={choices}
      selected={selected}
      onChoose={onChoose}
      dividerBefore={options[0]?.platform}
      attribute="search-source"
    />
  );
}
