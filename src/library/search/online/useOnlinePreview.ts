import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useEffect, useMemo, useState } from 'react';
import { useService } from '../../../kit/useService.ts';
import type { MusicClientFailureCode } from '../../../playback/musicClient.ts';
import { musicSourcesAtom, musicStatusKey } from '../../../playback/musicStatus.ts';
import { SEARCH_ONLINE } from '../../../playback/searchOnlinePref.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlatform,
  MusicTrack,
} from '../../../server/musicObjects.ts';
import type { MusicSearchKind } from '../../../server/musicProtocol.ts';
import type { OnlineKindState, OnlineSearch } from './onlineSearch.ts';

/**
 * 停顿多久才向平台要，毫秒；回车立即进结果页。后端被限流后搜索与专辑、艺人、歌单详情都要冷却一阵，
 * 打字触发的限流会连带打不开刚点开的页面，所以停顿不能再短
 */
const PAUSE_MS = 800;
/** 三类最多等多久，毫秒。到时还没答回的类别算失败，之后到了也不画进这次的下拉，免得把已显示的行往下推 */
const WAIT_MS = 5000;

const PREVIEW_KINDS = ['artist', 'album', 'track'] as const;
export type PreviewKind = (typeof PREVIEW_KINDS)[number];
/** 没取这一类时的空列表；每次渲染都是同一个引用，才比得出结果换没换 */
const NONE: readonly never[] = [];
/** 两份已有结论的内容是否相同 */
const sameView = (a: OnlinePreview, b: OnlinePreview) =>
  a.phase === 'ready' && b.phase === 'ready'
    ? a.artists === b.artists && a.albums === b.albums && a.tracks === b.tracks
    : a.phase === 'failed' && b.phase === 'failed' && a.failure === b.failure;

/** 下拉里在线音乐一区的样子；off 时整区不出 */
export type OnlinePreview =
  | { readonly phase: 'off' }
  | { readonly phase: 'waiting'; readonly kinds: readonly PreviewKind[] }
  | {
      readonly phase: 'failed';
      readonly kinds: readonly PreviewKind[];
      readonly failure: MusicClientFailureCode;
    }
  | {
      readonly phase: 'ready';
      /** 这批结果对应的搜索词；新词的结果未到时仍是上一个词 */
      readonly text: string;
      readonly kinds: readonly PreviewKind[];
      readonly artists: readonly MusicArtist[];
      readonly albums: readonly MusicAlbum[];
      readonly tracks: readonly MusicTrack[];
    };

export interface OnlinePreviewHandle {
  readonly view: OnlinePreview;
  /** 失败后再取一次：后端连不上时先重连 */
  retry(): void;
}

/**
 * 下拉里在线音乐一区的取数：开着「搜索时包含在线音乐」且有搜索词时，停顿后一起取这个来源能搜的艺人、专辑、曲目，
 * 三类都答回或等满 `WAIT_MS` 才交出；换词后在此之前交出同一平台上一次的结果或失败。
 * 没有在线音乐的来源、或网易云组件没下载时不问，问了也只会答没下载
 */
export function useOnlinePreview(search: OnlineSearch, draft: string): OnlinePreviewHandle {
  const store = useStore();
  const status = useService(musicStatusKey);
  const read = useAtomValueRawSync(status.state);
  const wanted = useAtomValueRawSync(SEARCH_ONLINE.atom);
  const sources = useAtomValueRawSync(musicSourcesAtom);
  const included = wanted && sources;
  const platform = useAtomValueRawSync(search.platform);
  const searched = useAtomValueRawSync(search.text);
  const states = {
    artist: useAtomValueRawSync(search.kinds.artist),
    album: useAtomValueRawSync(search.kinds.album),
    track: useAtomValueRawSync(search.kinds.track),
  };
  const text = draft.trim();
  const searchable = useAtomValueRawSync(search.searchable);
  const enabled =
    included && !(read.status === 'ready' && !read.music.platforms.includes(platform));
  const kinds = useMemo(
    () => PREVIEW_KINDS.filter((kind) => searchable.includes(kind)),
    [searchable],
  );
  // 重试只对点重试时的那个词立即请求；换了词照旧等停顿
  const [retried, setRetried] = useState({ text: '', count: 0 });
  const round = retried.text === text ? retried.count : 0;
  const [cutoff, setCutoff] = useState<{
    readonly text: string;
    readonly platform: MusicPlatform;
    readonly round: number;
    readonly kinds: ReadonlySet<PreviewKind>;
  } | null>(null);
  const [held, setHeld] = useState<{
    readonly platform: MusicPlatform;
    readonly text: string;
    readonly view: OnlinePreview;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    search.setText(text);
    if (!text) return;
    const pause = round ? 0 : PAUSE_MS;
    const start = setTimeout(() => search.load(kinds), pause);
    const atoms: Readonly<Record<PreviewKind, Atom<OnlineKindState<MusicSearchKind>>>> =
      search.kinds;
    const stop = setTimeout(() => {
      const ready = kinds.filter((kind) => store.get(atoms[kind]).status === 'ready');
      setCutoff({ text, platform, round, kinds: new Set(ready) });
    }, pause + WAIT_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(stop);
    };
  }, [enabled, search, store, text, platform, kinds, round]);

  const retry = () => {
    const again = () => setRetried({ text, count: round + 1 });
    const failures = kinds.map((kind) => states[kind].failure);
    if (failures.includes('backend-unavailable')) void status.reconnect().then(again);
    else again();
  };
  const current = (): OnlinePreview => {
    if (!enabled || !text) return { phase: 'off' };
    // 新词交给 `search` 之前，手上的状态还是上一个词的
    if (searched !== text) return { phase: 'waiting', kinds };
    const cut =
      cutoff?.text === text && cutoff.platform === platform && cutoff.round === round
        ? cutoff.kinds
        : null;
    const settled = (kind: PreviewKind) =>
      states[kind].status === 'ready' || states[kind].status === 'failed';
    if (!cut && !kinds.every(settled)) return { phase: 'waiting', kinds };
    const shown = kinds.filter(
      (kind) => states[kind].status === 'ready' && (!cut || cut.has(kind)),
    );
    if (!shown.length) {
      const failures = kinds.flatMap((kind) => states[kind].failure ?? []);
      if (failures.length && failures.every((failure) => failure === 'not-installed'))
        return { phase: 'off' };
      const failure = failures.includes('backend-unavailable')
        ? 'backend-unavailable'
        : (failures[0] ?? 'timeout');
      return { phase: 'failed', kinds, failure };
    }
    return {
      phase: 'ready',
      text,
      kinds,
      artists: shown.includes('artist') ? states.artist.items : NONE,
      albums: shown.includes('album') ? states.album.items : NONE,
      tracks: shown.includes('track') ? states.track.items : NONE,
    };
  };
  const fresh = current();
  if (fresh.phase === 'off') {
    if (held) setHeld(null);
  } else if (
    fresh.phase !== 'waiting' &&
    (held?.text !== text || held.platform !== platform || !sameView(held.view, fresh))
  )
    setHeld({ platform, text, view: fresh });
  // 同一个词重新请求（点重试、后端刚连上）时照常出占位
  const keep = fresh.phase === 'waiting' && held?.platform === platform && held.text !== text;
  return { view: keep ? held.view : fresh, retry };
}
