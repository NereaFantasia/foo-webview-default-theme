import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { briefNoticeAtom } from '../../../kit/briefNotice.ts';
import type { Store } from '../../../kit/store.ts';
import { useService } from '../../../kit/useService.ts';
import { objectOpenerKey, type ObjectOpener } from '../../../nav/objectOpener.ts';
import type { ObjectRef } from '../../../nav/objectRef.ts';
import { elsewhereKey, type Supplement } from '../../../playback/elsewhere.ts';
import { ELSEWHERE_HIDDEN, ELSEWHERE_SHOWN } from '../../../playback/elsewherePref.ts';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import { onlineKey } from '../../../playback/onlineTracks.ts';
import { PREFERRED_PLATFORM } from '../../../playback/preferredPlatform.ts';
import type { MusicPlatform, MusicTrack } from '../../../server/musicObjects.ts';
import { onlineSongSource } from '../../song/onlineSongSession.ts';
import { onlinePlayKey, type OnlinePlay } from './onlinePlay.ts';

/** 别的平台上的同一首：打开它的专辑页并定位到它，或直接播放它 */
export interface Elsewhere {
  readonly track: MusicTrack;
  open(): void;
  play(): unknown;
}

/** 一首在线曲目所在的专辑页，进去后定位到它；没有专辑时是它的单曲页 */
export function trackPlace({ ref, title, album }: MusicTrack): ObjectRef {
  return album?.ref
    ? {
        kind: 'onlineList',
        list: { kind: 'album', ref: album.ref, title: album.title, focus: ref.id },
      }
    : { kind: 'song', song: { ref, title } };
}

const elsewhereOf = (
  track: MusicTrack,
  { store, opener, player }: { store: Store; opener: ObjectOpener; player: OnlinePlay },
): Elsewhere => ({
  track,
  open: () => void opener.open(trackPlace(track)),
  play: () =>
    player.play([track], 0, onlineSongSource(track)).then((ok) => {
      if (!ok) store.set(briefNoticeAtom, { text: 'songs.playFailed' });
    }),
});

function useElsewhereActions() {
  const store = useStore();
  const opener = useService(objectOpenerKey);
  const player = useService(onlinePlayKey);
  return useMemo(() => ({ store, opener, player }), [store, opener, player]);
}

/**
 * 一行曲目在别的平台上的那份。`foreign` 的行本身就来自别的平台；`blocked` 的行显示时开始查找，找到之前与
 * 都没有时为 null
 */
export function useElsewhere(
  track: MusicTrack,
  { blocked, foreign = false }: { readonly blocked: boolean; readonly foreign?: boolean },
): Elsewhere | null {
  const service = useService(elsewhereKey);
  const actions = useElsewhereActions();
  const key = onlineKey(track.ref);
  const found = useAtomValueRawSync(
    useMemo(() => atom((get) => get(service.found).get(key) ?? null), [service, key]),
  );
  const looking = blocked && !foreign;
  useEffect(() => (looking ? service.want(track) : undefined), [service, looking, track]);
  const target = foreign ? track : looking ? found : null;
  return useMemo(() => target && elsewhereOf(target, actions), [target, actions]);
}

/**
 * 对置灰的行按回车：别的平台有这首时打开那里，没有时不动。`foreign` 的行本身就来自别的平台
 */
export function useOpenElsewhere(): (track: MusicTrack, foreign?: boolean) => void {
  const service = useService(elsewhereKey);
  const actions = useElsewhereActions();
  return useMemo(
    () =>
      (track, foreign = false) => {
        const found = foreign ? track : actions.store.get(service.found).get(onlineKey(track.ref));
        if (found) elsewhereOf(found, actions).open();
      },
    [service, actions],
  );
}

/**
 * `from` 以外能查找这一种对象的平台，随平台状态与首选平台变。
 * 页面自动列出的内容用 `listed`，只取用户在设置里允许的平台；用户主动查找时不用
 */
export function usePlatformsElsewhere(
  from: MusicPlatform,
  kind: 'track' | 'album' | 'artist' = 'track',
  { listed = false }: { readonly listed?: boolean } = {},
): readonly MusicPlatform[] {
  const service = useService(elsewhereKey);
  const status = useAtomValueRawSync(useService(musicStatusKey).state);
  const preferred = useAtomValueRawSync(PREFERRED_PLATFORM.atom);
  const shown = useAtomValueRawSync(ELSEWHERE_SHOWN.atom);
  const hidden = useAtomValueRawSync(ELSEWHERE_HIDDEN.atom);
  // 服务读的就是这几份状态
  return useMemo(() => {
    void status;
    void preferred;
    void shown;
    void hidden;
    return listed ? service.listed(from, kind) : service.platforms(from, kind);
  }, [service, from, kind, listed, status, preferred, shown, hidden]);
}

const NOTHING: Supplement = {};

/** 补进页面的别的平台上的内容。`key` 变了才重取；为 null 时还不能取，或这里不用补 */
export function useSupplement(
  key: string | null,
  load: (signal: AbortSignal) => Promise<Supplement>,
): Supplement {
  const service = useService(elsewhereKey);
  const latest = useRef(load);
  useLayoutEffect(() => {
    latest.current = load;
  });
  useEffect(
    () => (key === null ? undefined : service.fill(key, (signal) => latest.current(signal))),
    [service, key],
  );
  const fills = useAtomValueRawSync(service.fills);
  return (key !== null && fills.get(key)) || NOTHING;
}
