import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { isHostPlaylist } from '../../host/hostPlaylists.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { readOnlineListSubject, type OnlineListSubject } from '../../nav/places.ts';
import { LIBRARY_SOURCE, refOfSource, sourceLabel } from '../playbackSource.ts';
import { useService } from '../../kit/useService.ts';
import { queueKey } from './queueServices.ts';
import { upListAtom } from './upNext.ts';

/**
 * 来源缩略图按曲目拼的画法：专辑画封面，播放列表与私人 FM 一类电台拼四格，种子电台画当前曲目（种子）的封面，其余地点画图标
 * 来源自己有封面时（`online`、`artwork`）画它的，读不到或加载失败时才按曲目拼
 */
export type UpNextSourceKind = 'album' | 'playlist' | 'seed' | 'other';

export interface UpNextSource {
  /** 节头写的来源，如「专辑 · Modal Soul」 */
  readonly label: string;
  readonly shortLabel: string;
  readonly kind: UpNextSourceKind;
  /** 一轮起播的标识：在播列表的 GUID，在专用列表里时加上来源。从主题起播时多半复制一张新列表，GUID 随之更换 */
  readonly key: string;
  /** 从在线歌单或艺人热门曲目起播时的那张列表，缩略图优先画它的封面或头像；其余为 null */
  readonly online: OnlineListSubject | null;
  /** 来源记下的封面地址，只有电台可能有；其余为 null */
  readonly artwork: string | null;
  /** 点节头去来源，进历史 */
  open(): void;
}

/**
 * 「接下来」节头写的来源。曲目在一张普通播放列表里时写它的名字、点了去那张列表；在主题起播用的专用列表里时
 * 写播放来源（播放列表、专辑、艺人、歌曲、流派、文件夹），点了去来源的家；来源没有记录，或曲目在宿主自己建的列表里，
 * 写「媒体库」。文字与播放来源用同一套（`sourceLabel`）。专用列表与宿主自己建的列表的名字不出现在界面上
 */
export function useUpNextSource(): UpNextSource | null {
  const t = useAtomValueRawSync(translateAtom);
  const { deps } = useService(queueKey);
  const { list } = useAtomValueRawSync(upListAtom);
  const source = useAtomValueRawSync(deps.source);
  const subject =
    source?.kind === 'onlinePlaylist' || source?.kind === 'onlineArtist' ? source.subject : null;
  const online = useMemo(
    () => (subject === null ? null : readOnlineListSubject(subject)),
    [subject],
  );
  if (!list) return null;
  if (list.name !== deps.libraryList && !isHostPlaylist(list.name)) {
    return {
      label: sourceLabel({ kind: 'playlist', subject: list.guid, name: list.name }, t),
      shortLabel: list.name,
      kind: 'playlist',
      key: list.guid,
      online: null,
      artwork: null,
      open: () => deps.openPlaylist(list.guid),
    };
  }
  const shown = source ?? LIBRARY_SOURCE;
  const label = sourceLabel(shown, t);
  const name = shown.kind === 'library' ? '' : shown.name;
  const kind =
    shown.kind === 'album' || shown.kind === 'onlineAlbum'
      ? 'album'
      : shown.kind === 'radio' && refOfSource(shown)
        ? 'seed'
        : shown.kind === 'playlist' || shown.kind === 'onlinePlaylist' || shown.kind === 'radio'
          ? 'playlist'
          : 'other';
  // 种子正在播放时起播不换专用列表，GUID 不变，靠来源分出新的一轮
  const key = `${list.guid}\n${JSON.stringify(shown)}`;
  const artwork = shown.kind === 'library' ? null : (shown.artwork ?? null);
  return {
    label,
    shortLabel: name || label,
    kind,
    key,
    online,
    artwork,
    open: () => deps.openSource(),
  };
}
