import { atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import type { LyricsPrefsService } from '../lyrics/lyricsPrefs.ts';
import type { AppleLyricsAccess } from '../lyrics/online/appleLyrics.ts';
import { localeAtom } from '../i18n/locale.ts';
import {
  answerWithin,
  appleLyricsStorefront,
  type AppleMusicService,
} from '../playback/appleMusic.ts';

/**
 * 每次最多等这么久，毫秒；与其他歌词来源的时限一致。模块第一次使用要下载几 MB，会超过它：
 * 这时不取消请求，让下载做完，下一首就能用上
 */
const WAIT_MS = 12_000;

/** 把 Apple Music 模块接给歌词。`pref` 是去掉了此刻用不了的来源的歌词偏好 */
export function appleLyricsAccess(
  store: Store,
  apple: Pick<AppleMusicService, 'installed' | 'account' | 'ask'>,
  prefs: Pick<LyricsPrefsService, 'pref'>,
) {
  const storefront = atom((get) =>
    get(apple.installed) ? appleLyricsStorefront(get(apple.account)) : null,
  );
  // 没登录时不算在来源里：歌词缓存按来源分，登录后才不会用到登录前记下的「没有」
  const pref = atom((get) => {
    const all = get(prefs.pref);
    return get(storefront) !== null || !all.sources?.includes('apple')
      ? all
      : { ...all, sources: all.sources.filter((id) => id !== 'apple') };
  });
  const access: AppleLyricsAccess = {
    allowed: () =>
      store.get(apple.installed) && store.get(prefs.pref).sources?.includes('apple') === true,
    storefront: () => store.get(storefront),
    songs: (input, signal) =>
      answerWithin(
        apple.ask('candidates', input, (data) => ({ data })).then(({ data }) => data),
        WAIT_MS,
        signal,
      ),
    lyrics: (id, signal) =>
      answerWithin(
        apple
          .ask('lyrics', { id, language: store.get(localeAtom).active }, (data) =>
            data === null || typeof data === 'string' ? { text: data } : null,
          )
          .then(({ text }) => text),
        WAIT_MS,
        signal,
      ),
  };
  return { pref, access };
}
