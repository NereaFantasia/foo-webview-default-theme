import type { Store } from '../../../kit/store.ts';
import { answerWithin, type AppleMusicService } from '../../../playback/appleMusic.ts';
import { isRecord } from '../../../server/musicObjects.ts';
import { BIOGRAPHY_TEXT_LIMIT, biographyArtist } from '../biographyModel.ts';
import type { BiographyRelatedArtist } from '../details/biographyDetailsModel.ts';
import {
  appleAnyArtistPageUrl,
  appleArtistId,
  appleArtistPageUrl,
  appleFallbackPageUrl,
  readAppleSearch,
  type AppleArtistHit,
} from './appleCatalog.ts';
import type { AppleClient } from './appleClient.ts';
import { appleAvatarUrl, appleImageBase, readAppleWide } from './appleMedia.ts';
import { appleNameMatches } from './appleMatch.ts';
import { appleParagraphs, appleTextLanguage, readGenres, type AppleProfile } from './applePage.ts';

/** 模块只是补充，最多等这么久，毫秒；不取消请求，第一次使用时的下载因此能做完 */
const WAIT_MS = 6000;
/** 查询失败后隔多久可以再试，毫秒 */
const RETRY_MS = 30_000;
const PLACE = { storefront: 'cn', kind: 'artists' } as const;
/** 国区艺人详情不提供相似艺人，依次向港区与美区跨地区补查 */
const SIMILAR_STOREFRONTS = ['hk', 'us'] as const;
const MAX_SIMILAR = 6;
/** 网页把边长不小于它的艺人图按脸部裁成头图；实测归纳，Apple 没有公开规则 */
const WIDE_AVATAR = 2400;

/** iTunes 搜索应答里的一位艺人，`readAppleSearch` 读得懂的写法 */
const row = (hit: Pick<AppleArtistHit, 'name' | 'genre'> & { id: unknown; url: unknown }) => ({
  wrapperType: 'artist',
  artistId: hit.id,
  artistName: hit.name,
  primaryGenreName: hit.genre,
  artistLinkUrl: hit.url,
});

function readHits(answer: unknown): readonly AppleArtistHit[] | null {
  if (!isRecord(answer) || !Array.isArray(answer.items)) return null;
  return readAppleSearch({
    results: answer.items.filter(isRecord).map((item) =>
      row({
        id: item.id,
        name: typeof item.name === 'string' ? item.name : '',
        genre: Array.isArray(item.genres) ? String(item.genres[0] ?? '') : '',
        url: item.url,
      }),
    ),
  });
}

function readSimilar(answer: unknown): readonly BiographyRelatedArtist[] | null {
  if (!isRecord(answer)) return null;
  const shelves = isRecord(answer.shelves) ? answer.shelves : null;
  const shelf = shelves && isRecord(shelves['similar-artists']) ? shelves['similar-artists'] : null;
  if (!shelf || !Array.isArray(shelf.items)) return [];
  const seen = new Set<string>();
  const out: BiographyRelatedArtist[] = [];
  for (const entry of shelf.items) {
    if (!isRecord(entry)) continue;
    const artist = typeof entry.name === 'string' ? biographyArtist(entry.name) : null;
    if (!artist) continue;
    const key = artist.toLowerCase();
    if (seen.has(key)) continue;
    const id = appleArtistId(entry.id);
    const url = appleAnyArtistPageUrl(entry.url) ?? (id ? appleFallbackPageUrl(id) : null);
    if (!url) continue;
    seen.add(key);
    const base = isRecord(entry.image) ? appleImageBase(entry.image.url) : null;
    out.push({ artist, url, ...(base ? { image: appleAvatarUrl(base) } : {}) });
    if (out.length >= MAX_SIMILAR) break;
  }
  return out;
}

/** 模块的艺人详情读成与艺人页相同的内容；地址或名字对不上这位艺人时读不出 */
function readProfile(answer: unknown, id: string): AppleProfile | null {
  if (!isRecord(answer)) return null;
  const url = appleArtistPageUrl(answer.url, id);
  const name = typeof answer.name === 'string' ? biographyArtist(answer.name) : null;
  if (!url || !name) return null;
  const { biography } = answer;
  const found = appleParagraphs(
    isRecord(biography) && typeof biography.text === 'string' ? biography.text : '',
  );
  const paragraphs = found.join('\n').length > BIOGRAPHY_TEXT_LIMIT ? [] : found;
  const avatar = isRecord(answer.image) ? answer.image : {};
  const image = appleImageBase(avatar.url);
  const artworks = isRecord(answer.artworks) ? answer.artworks : {};
  const banner = artworks.centeredFullscreenBackground;
  // 与网页头图的取法一致：有专用宽幅图用它，否则裁够大的艺人图
  const wide =
    readAppleWide({ url: isRecord(banner) ? banner.url : null, crop: 'sr' }) ??
    (image && Number(avatar.width) >= WIDE_AVATAR ? { url: image, crop: 'vf' } : null);
  return {
    id,
    name,
    url,
    paragraphs,
    textLanguage: paragraphs.length ? appleTextLanguage(paragraphs.join('\n')) : null,
    genres: readGenres(answer.genres),
    image,
    // ponytail: 抽查的国区缺席艺人都没有艺术字与动态图，遇到有的再读 `artworks`、`motions`
    logo: null,
    motion: null,
    wide,
  };
}

/**
 * 装了 Apple Music 模块时，用它补上 iTunes 与艺人页没有的：iTunes 搜不到的艺人、只给了外文名的艺人的
 * 中文名，没有简介的艺人的编辑介绍，以及国区缺失的相似艺人。图片仍取艺人页，那里另有裁切方式与底色；
 * 国区没有艺人页的艺人，资料与图片按账号所在地区从模块取。没装时与 `client` 相同
 */
export function withAppleModule(
  client: AppleClient,
  store: Store,
  apple: Pick<AppleMusicService, 'installed' | 'account' | 'ask'>,
): AppleClient {
  const installed = () => store.get(apple.installed);

  return {
    ...client,
    async search(term, alive = () => true, language) {
      const found = await client.search(term, alive, language);
      if (found.kind === 'failed' || !alive() || !installed()) return found;
      const hits = new Map(readAppleSearch(found.data).map((hit) => [hit.id, hit]));
      if ([...hits.values()].some((hit) => appleNameMatches(hit.name, term))) return found;
      let extra: readonly AppleArtistHit[];
      try {
        extra = await answerWithin(apple.ask('search', { ...PLACE, term }, readHits), WAIT_MS);
      } catch {
        // 两边都没有给出艺人时还不能断定没有
        return hits.size
          ? found
          : { kind: 'failed', problem: 'network', retryAt: Date.now() + RETRY_MS };
      }
      for (const hit of extra) {
        const known = hits.get(hit.id);
        if (!known) hits.set(hit.id, hit);
        else if (appleNameMatches(hit.name, term)) hits.set(hit.id, { ...known, name: hit.name });
      }
      return { kind: 'data', data: { results: [...hits.values()].map(row) } };
    },
    async introduction(id, language) {
      if (!installed()) return null;
      const input = { ...PLACE, id, ...(language === 'en' ? { language } : {}) };
      const { text } = await answerWithin(
        apple.ask('details', input, (answer) => {
          if (!isRecord(answer)) return null;
          const { biography } = answer;
          return {
            text: isRecord(biography) && typeof biography.text === 'string' ? biography.text : null,
          };
        }),
        WAIT_MS,
      );
      return text;
    },
    async similar(id, language) {
      if (!installed()) return [];
      for (const storefront of SIMILAR_STOREFRONTS) {
        const input = {
          storefront,
          kind: 'artists',
          id,
          ...(language === 'en' ? { language: 'en-GB' } : {}),
        };
        try {
          const found = await answerWithin(apple.ask('details', input, readSimilar), WAIT_MS);
          if (found.length > 0) return found;
        } catch {
          // 单个地区补查失败时继续回落下一地区
        }
      }
      return [];
    },
    async regional(id, language) {
      if (!installed()) return null;
      const account = store.get(apple.account);
      // 账号还没读到时不能断定其他地区也没有
      if (account.status === 'unknown') throw new Error('Apple Music 账号状态未知');
      if (account.status !== 'signed-in' || account.profile.storefront === 'cn') return null;
      const input = {
        storefront: account.profile.storefront,
        kind: 'artists',
        id,
        ...(language === 'en' ? { language: 'en-GB' } : {}),
      };
      return answerWithin(
        apple.ask('details', input, (answer) => readProfile(answer, id)),
        WAIT_MS,
      );
    },
  };
}
