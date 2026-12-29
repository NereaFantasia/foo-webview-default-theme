import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import { onlineRefOf, onlineTracksAtom, withOnlineTrack } from '../../playback/onlineTracks.ts';
import { libraryViewBusyAtom } from '../../playback/libraryView.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { queueViewAtom } from '../../playback/queue/queueState.ts';
import { queueReviewAtom } from '../../playback/queue/review/queueReview.ts';
import { upCurrentAtom, upEarlierAtom, upNextAtom } from '../../playback/queue/upNext.ts';
import { coverflowItems, type CoverflowItem } from '../scene/coverflowItems.ts';

/** 在线曲目取得展示信息之前采用的空标签。此时宿主提供的是音频流内嵌的标签，可能属于其他曲目 */
const UNTAGGED: Pick<
  Track,
  'title' | 'artist' | 'artists' | 'album' | 'albumArtist' | 'albumArtists'
> = { title: '', artist: '', artists: [], album: '', albumArtist: '', albumArtists: [] };

const sameTrack = (a: Track | null, b: Track | null) =>
  a !== null && b !== null && a.handle === b.handle && a.subsong === b.subsong;

/** 正在播放的曲目。快照与播放服务指向同一首时采用播放服务的数据，以反映评分等更改。没有快照时同样采用播放服务的数据 */
function shownCurrent(playing: Track | null, listed: Track | null): Track | null {
  if (!listed) return playing;
  return sameTrack(playing, listed) ? playing : listed;
}

/**
 * 下一首正在打开，或主题正在分几步改动播放序列。期间条目表是中间状态：目标临时排在队首，或先移除再插回。
 * 舞台应沿用之前的条目表，见 `useSettledItems`
 */
export const caseItemsPendingAtom: Atom<boolean> = atom(
  (get) => get(queueViewAtom).starting || get(libraryViewBusyAtom),
);

/**
 * 开始播放条目表中的曲目后应浏览的条目。曲目不是正在播放的条目时返回其键，它成为正在播放的条目后恢复跟随。
 * 在线曲目打开较慢，若开始播放时立即恢复跟随，整串盒子会先滚动回原来的曲目，打开后再滚动到新曲目
 */
export function browseOnPlay(items: readonly CoverflowItem[], key: string): string | null {
  const item = items.find((entry) => entry.key === key);
  return item && item.kind !== 'current' ? key : null;
}

/**
 * CD 盒的条目表，顺序与 Coverflow 相同。正在播放的条目与「之前的曲目」「接下来」取自同一份快照（`upCurrentAtom`），
 * 三部分在同一帧更新：切歌后快照读取完成之前，仍以上一首为正在播放的条目，避免新曲目与旧的前后曲目同时出现。
 * 在线曲目采用展示信息，书脊、封底与曲目表据此印刷
 */
export const caseItemsAtom: Atom<CoverflowItem[]> = atom((get) => {
  const current = shownCurrent(get(currentTrackAtom), get(upCurrentAtom));
  const online = get(onlineTracksAtom);
  return coverflowItems({
    review: get(queueReviewAtom).rows,
    earlier: get(upEarlierAtom),
    current,
    queue: get(queueViewAtom).entries,
    upNext: get(upNextAtom),
  }).map((item) => {
    if (!item.track) return item;
    const track = withOnlineTrack(item.track, online);
    if (track !== item.track) return { ...item, track };
    return onlineRefOf(track.path) ? { ...item, track: { ...track, ...UNTAGGED } } : item;
  });
});
