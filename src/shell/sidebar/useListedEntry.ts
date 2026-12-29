import { useAtomValueRawSync } from 'jotai/react';
import type { PlaceId } from '../../nav/places.ts';
import type { SidebarEntry } from '../../nav/sidebar/sidebarNav.ts';
import { musicSourcesAtom } from '../../playback/musicStatus.ts';
import { downloadEnabledAtom } from '../../track/download/prefs.ts';

/**
 * 侧边栏此刻列不列出某一项。没有在线音乐的来源时不列在线音乐的入口，下载没有打开时不列「下载」；
 * `omit` 里的地点不列出：浏览面板承载不了视频与设置
 */
export function useListedEntry(omit?: ReadonlySet<PlaceId>): (item: SidebarEntry) => boolean {
  const sources = useAtomValueRawSync(musicSourcesAtom);
  const downloads = useAtomValueRawSync(downloadEnabledAtom);
  return ({ id, place, online }) =>
    !omit?.has(place) && (sources || !online) && (downloads || id !== 'downloads');
}
