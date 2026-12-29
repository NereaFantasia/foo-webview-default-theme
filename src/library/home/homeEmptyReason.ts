import type { MessageKey } from '../../i18n/en.ts';
import type { MusicDiscoverKind } from '../../server/musicDiscover.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import type { MusicPersonalKind } from '../../server/musicPersonal.ts';
import type { HomePlatform, HomeSource } from './homeOnline.ts';
import type { HomeSection } from './homeSections.ts';

const PERSONAL: Partial<Record<HomeSection, MusicPersonalKind>> = {
  'recent-played': 'recent',
  'for-you': 'for-you',
  shelves: 'shelves',
  'album-picks': 'album-picks',
  style: 'style',
  radar: 'radar',
  because: 'similar',
  'artist-new': 'artist-new',
};
const DISCOVER: Partial<Record<HomeSection, MusicDiscoverKind>> = {
  'new-tracks': 'new-tracks',
  charts: 'charts',
};
/** 只看给出自己分组的平台时，这几行的内容已在分组里，不单独成行 */
const IN_SHELVES: ReadonlySet<HomeSection> = new Set(['for-you', 'album-picks', 'artist-new']);
/** 内容全部来自播放统计的行 */
const PLAYED: ReadonlySet<HomeSection> = new Set([
  'gems',
  'daily-picks',
  'most-played',
  'on-this-day',
]);

export interface HomeEmptyReason {
  readonly key: MessageKey;
  /** 文案里的 `{platform}` */
  readonly platform?: MusicPlatform;
}

/** 一行没有内容的原因；能给内容、只是此刻没有时为 null */
export function homeEmptyReason(
  section: HomeSection,
  {
    source,
    platforms,
    statistics,
  }: {
    readonly source: HomeSource;
    readonly platforms: readonly HomePlatform[];
    /** 是否安装 foo_playcount，没有探明时为 null */
    readonly statistics: boolean | null;
  },
): HomeEmptyReason | null {
  if (PLAYED.has(section)) return statistics === false ? { key: 'query.needsPlaycount' } : null;
  const personal = PERSONAL[section];
  const discover = DISCOVER[section];
  const gives = (item: HomePlatform) =>
    (personal !== undefined && item.personal.includes(personal)) ||
    (discover !== undefined && item.kinds.includes(discover));
  if (!personal && !discover) return null;
  if (source === 'all') {
    const owner = platforms.find(gives);
    if (owner)
      return section === 'shelves'
        ? { key: 'home.emptyOtherSource', platform: owner.platform }
        : null;
    return personal && platforms.every((item) => item.account === null)
      ? { key: 'home.emptySignIn' }
      : { key: 'home.emptyUnsupported' };
  }
  const only = platforms.find((item) => item.platform === source);
  if (!only) return null;
  const { platform } = only;
  if (gives(only))
    return IN_SHELVES.has(section) && only.personal.includes('shelves')
      ? { key: 'home.emptyInShelves', platform }
      : null;
  return personal && only.account === null
    ? { key: 'home.stationSignIn', platform }
    : { key: 'home.emptyNotProvided', platform };
}
