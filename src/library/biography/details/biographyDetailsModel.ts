import { FACT_GAP } from '../../../kit/factGap.ts';
import { appleAnyArtistPageUrl, appleArtistPageUrl } from '../apple/appleCatalog.ts';
import { appleAvatarUrl, appleImageBase, readApplePhoto } from '../apple/appleMedia.ts';
import {
  BIOGRAPHY_DEFAULT_TTL,
  biographyArtist,
  lastfmArtistUrl,
  type BiographyLanguage,
  type BiographyPhoto,
  type BiographySource,
  type BiographySubject,
} from '../biographyModel.ts';
import { readLastfmPhotoValue } from '../online/lastfmPhoto.ts';

/** 有 kind 的来自 MusicBrainz，按界面语言显示；没有的是网页资料栏原文 */
export type BiographyFactKind = 'born' | 'died' | 'formed' | 'disbanded' | 'area' | 'aliases';

export const BIOGRAPHY_FACT_KINDS: readonly BiographyFactKind[] = [
  'born',
  'died',
  'formed',
  'disbanded',
  'area',
  'aliases',
];

export interface BiographyFact {
  readonly kind?: BiographyFactKind;
  readonly label: string;
  readonly value: string;
}

/** 有 kind 的按界面语言显示；没有的（网页上抄来的）照原文显示 label */
export type BiographyCounterKind = 'listeners' | 'plays';

export interface BiographyCounter {
  readonly kind?: BiographyCounterKind;
  readonly label: string;
  readonly value: number;
}

export interface BiographyRelatedArtist {
  readonly artist: string;
  readonly url: string;
  /** 头像的地址，末段是尺寸；来源没给时省略 */
  readonly image?: string;
}

export interface BiographyDetails {
  readonly source: BiographySource;
  readonly artist: string;
  readonly language: BiographyLanguage;
  readonly url: string;
  readonly fetchedAt: number;
  readonly expiresAt: number;
  /** Apple 来源的曲风也放在这里，只显示文字 */
  readonly tags: readonly string[];
  /** Apple 来源没有听众数、播放数，恒为空 */
  readonly counters: readonly BiographyCounter[];
  /** 相似艺人；Apple 来源装了模块时跨地区补查，最多 6 位 */
  readonly similar: readonly BiographyRelatedArtist[];
  readonly photo?: BiographyPhoto | null;
}

export function biographyField(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' && !!value.trim() && value.length <= limit && !/[\p{Cc}]/u.test(value)
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 一项资料给人看的写法。存下来的日期、地点与别名用间隔号连接，显示时换成空一个字宽 */
export function factText({ value }: BiographyFact): string {
  return value.replaceAll(' · ', FACT_GAP);
}

export function readBiographyFacts(value: unknown): readonly BiographyFact[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((item: unknown): BiographyFact[] => {
    if (!record(item) || !biographyField(item['label'], 80)) return [];
    if (!biographyField(item['value'], 512)) return [];
    const kind = BIOGRAPHY_FACT_KINDS.find((entry) => entry === item['kind']);
    return [{ ...(kind ? { kind } : {}), label: item['label'], value: item['value'] }];
  });
}

/**
 * 读回缓存里的附加资料。`subject` 缺省按 Last.fm（身份就是 `artist`）；Apple 来源的页面地址
 * 要对上 `subject.id` 这位艺人，没有听众数，相似艺人只收合法的 Apple 艺人页地址
 */
export function readBiographyDetails(
  value: unknown,
  artist: string,
  language: BiographyLanguage,
  now: number,
  subject: BiographySubject = { source: 'lastfm', id: artist },
): BiographyDetails | undefined {
  if (!record(value)) return undefined;
  const { fetchedAt, expiresAt } = value;
  const apple = subject.source === 'apple';
  const url = apple
    ? appleArtistPageUrl(value['url'], subject.id)
    : value['url'] === lastfmArtistUrl(artist, language)
      ? value['url']
      : null;
  if (
    value['artist'] !== artist ||
    value['language'] !== language ||
    !url ||
    typeof fetchedAt !== 'number' ||
    !Number.isFinite(fetchedAt) ||
    fetchedAt < 0 ||
    fetchedAt > now ||
    typeof expiresAt !== 'number' ||
    !Number.isFinite(expiresAt) ||
    expiresAt < fetchedAt ||
    expiresAt - fetchedAt > BIOGRAPHY_DEFAULT_TTL ||
    !Array.isArray(value['tags']) ||
    !Array.isArray(value['counters']) ||
    !Array.isArray(value['similar'])
  )
    return undefined;
  const photo =
    value['photo'] === undefined
      ? undefined
      : apple
        ? readApplePhoto(value['photo'], url)
        : readLastfmPhotoValue(value['photo'], artist, language);
  return {
    source: subject.source,
    artist,
    language,
    url,
    fetchedAt,
    expiresAt,
    ...(photo === undefined ? {} : { photo }),
    tags: [
      ...new Set(value['tags'].filter((tag: unknown): tag is string => biographyField(tag, 80))),
    ].slice(0, 8),
    counters: (apple ? [] : value['counters'].slice(0, 2)).flatMap((item: unknown) =>
      record(item) &&
      biographyField(item['label'], 80) &&
      typeof item['value'] === 'number' &&
      Number.isSafeInteger(item['value']) &&
      item['value'] >= 0
        ? [
            {
              ...(item['kind'] === 'listeners' || item['kind'] === 'plays'
                ? { kind: item['kind'] }
                : {}),
              label: item['label'],
              value: item['value'],
            },
          ]
        : [],
    ),
    similar: value['similar'].slice(0, 6).flatMap((item: unknown) => {
      if (
        !record(item) ||
        typeof item['artist'] !== 'string' ||
        biographyArtist(item['artist']) !== item['artist'] ||
        item['artist'].toLowerCase() === artist.toLowerCase()
      )
        return [];
      if (apple) {
        const similarUrl = appleAnyArtistPageUrl(item['url']);
        if (!similarUrl || appleArtistPageUrl(similarUrl, subject.id)) return [];
        const base = appleImageBase(item['image']);
        return [
          {
            artist: item['artist'],
            url: similarUrl,
            ...(base ? { image: appleAvatarUrl(base) } : {}),
          },
        ];
      }
      const expected = lastfmArtistUrl(item['artist'], language);
      return item['url'] === expected ? [{ artist: item['artist'], url: expected }] : [];
    }),
  };
}
