import { Cloud16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import { SourceMenu, type SourceChoice } from '../SourceMenu.tsx';
import { HomePageContext, useHomeServices } from './homeContext.ts';
import type { HomeSource } from './homeOnline.ts';
import styles from './HomeSourceMenu.module.css';

/** 首页页头的来源菜单，只管在线的行；能给公共推荐的平台不到两家时不出 */
export function HomeSourceMenu() {
  const t = useAtomValueRawSync(translateAtom);
  const { online } = useHomeServices();
  const platforms = useAtomValueRawSync(online.platforms);
  const source = useAtomValueRawSync(online.source);
  if (platforms.length < 2) return null;
  const choices: readonly SourceChoice<HomeSource>[] = [
    { value: 'all', label: t('home.allPlatforms'), mark: <Cloud16Regular /> },
    ...platforms.map((item) => ({
      value: item.platform,
      label: platformName(t, item.platform),
      mark: <PlatformMark logo={item.logo} />,
    })),
  ];
  return (
    <SourceMenu
      choices={choices}
      selected={source}
      onChoose={online.setSource}
      attribute="home-source"
    />
  );
}

/** 一项所在的平台：来源包给的 LOGO（没有时为 null）与平台名 */
export interface RowMark {
  readonly logo: string | null;
  readonly name: string;
}

function useMarkOf(): (platform: MusicPlatform) => RowMark {
  const t = useAtomValueRawSync(translateAtom);
  const offered = useAtomValueRawSync(useHomeServices().online.platforms);
  return (platform) => ({
    logo: offered.find((item) => item.platform === platform)?.logo ?? null,
    name: platformName(t, platform),
  });
}

/**
 * 行标题后的平台标识：看全部平台、而这一行只有一家时给出。混了几家时由各项自己标，只看一家时不标；
 * 类别页整页是同一家，也不标
 */
export function useRowSource(platforms: readonly MusicPlatform[]): RowMark | undefined {
  const markOf = useMarkOf();
  const source = useAtomValueRawSync(useHomeServices().online.source);
  const mixed = useContext(HomePageContext) !== 'category' && source === 'all';
  const [only, ...others] = new Set(platforms);
  return mixed && only && !others.length ? markOf(only) : undefined;
}

/**
 * 在线一行里各项的平台标识：这一行混了几家时，按项的平台给出标识；只有一家时为 null，不标，
 * 标识画在行标题后，见 `useRowSource`
 */
export function useRowMarks(
  platforms: readonly MusicPlatform[],
): ((platform: MusicPlatform) => RowMark) | null {
  const markOf = useMarkOf();
  return new Set(platforms).size < 2 ? null : markOf;
}

/** 压在封面上的平台标识，位置由所在的容器定 */
export function PlatformBadge({ mark }: { readonly mark: RowMark }) {
  return (
    <span className={styles.badge} role="img" aria-label={mark.name} data-tip={mark.name}>
      <PlatformMark logo={mark.logo} />
    </span>
  );
}

/** 与文字同排的平台标识，用在行标题后，以及封面太小、压不下角标的地方 */
export function PlatformInline({ mark }: { readonly mark: RowMark }) {
  return (
    <span className={styles.inline} role="img" aria-label={mark.name} data-tip={mark.name}>
      <PlatformMark logo={mark.logo} />
    </span>
  );
}
