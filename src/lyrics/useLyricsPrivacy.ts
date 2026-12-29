import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { lyricsPrefsKey } from './lyricsPrefs.ts';

/** 开启在线歌词会把哪些信息发给谁。Apple Music 要用户自己选，选了才列出 */
export function useLyricsPrivacy(): string {
  const t = useAtomValueRawSync(translateAtom);
  const { sources } = useAtomValueRawSync(useService(lyricsPrefsKey).pref);
  return t(sources?.includes('apple') ? 'lyrics.privacyApple' : 'lyrics.privacy');
}
