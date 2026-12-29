import { appleImageUrl } from '../../playback/appleMusic.ts';
import { parseLyricsText } from '../lyricsText.ts';
import { appleSongs, appleTerm, type AskAppleSongs } from './appleTrack.ts';
import { compareTrack, DEFAULT_MINIMUM, levelRank } from './lyricsMatch.ts';
import type { LyricsCandidate, LyricsQuery, LyricsSource } from './lyricsSource.ts';

/** 候选封面的边长，像素 */
const COVER_SIZE = 128;

/** 歌词这边用到的 Apple Music 模块 */
export interface AppleLyricsAccess {
  /** 用户打开了这个来源，可以把曲名与艺人发给 Apple */
  allowed(): boolean;
  /** 能取官方歌词的账号所在的地区，没有时为 null */
  storefront(): string | null;
  readonly songs: AskAppleSongs;
  /** 官方歌词的原文；这首没有歌词时答 null，请求失败时拒绝 */
  lyrics(id: string, signal?: AbortSignal): Promise<string | null>;
}

const isSame = (query: LyricsQuery, candidate: LyricsCandidate) =>
  levelRank(compareTrack(query, candidate).level) <= levelRank(DEFAULT_MINIMUM);

/** Apple Music 的官方歌词，要登录并有订阅。歌词按账号的地区取，所以只在那个地区里找歌 */
export function createAppleSource(apple: AppleLyricsAccess): LyricsSource {
  return {
    id: 'apple',
    async search(query, signal) {
      const storefront = apple.storefront();
      if (!storefront) return [];
      const found: LyricsCandidate[] = [];
      // 缺省的写法对不上时再按英文查一次：标签可能是英文名或罗马字
      for (const language of [undefined, 'en']) {
        let answer: unknown;
        try {
          answer = await apple.songs(
            {
              kind: 'songs',
              storefront,
              ...(language ? { language } : {}),
              query: query.keywords ?? appleTerm(query),
            },
            signal,
          );
        } catch {
          return 'failed';
        }
        for (const song of appleSongs(answer)) {
          if (song.silent) continue;
          const coverUrl = appleImageUrl(song.image, COVER_SIZE);
          found.push({
            source: 'apple',
            ref: song.id,
            title: song.title,
            artists: song.artists,
            album: song.album,
            durationMs: song.durationMs,
            ...(coverUrl ? { coverUrl } : {}),
          });
        }
        if (query.keywords ? found.length : found.some((item) => isSame(query, item))) break;
      }
      return found;
    },
    async fetch(candidate, signal) {
      try {
        const text = await apple.lyrics(candidate.ref, signal);
        return text === null ? 'missing' : (parseLyricsText(text) ?? 'failed');
      } catch {
        return 'failed';
      }
    },
  };
}
