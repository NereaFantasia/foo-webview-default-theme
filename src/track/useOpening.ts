import { useAtomValueRawSync } from 'jotai/react';
import { onlineOpeningAtom } from '../playback/onlineLaunch.ts';

/** 点播后正在等这一首在线曲目打开；`key` 是它的 `onlineKey`，本地曲目不给 */
export function useOpening(key: string | null | undefined): boolean {
  return useAtomValueRawSync(onlineOpeningAtom) === (key ?? undefined);
}
