import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import { onlineKey, onlineTracksAtom, withOnlineTrack } from '../../playback/onlineTracks.ts';
import type { MusicAbout } from '../../server/musicFacts.ts';
import type { MusicRef, MusicTrack } from '../../server/musicObjects.ts';
import {
  startTrackInfo,
  type TrackInfoHost,
  type TrackInfoService,
} from '../../track/info/trackInfo.ts';
import { onlineListSource, onlineSearchSource } from '../search/online/onlinePlay.ts';
import type { InfoRead } from '../../track/info/trackInfoModel.ts';
import { bareTrack, type SongDeps, type SongParts } from './songSession.ts';

export interface OnlineSongSession extends SongParts {
  /** 取到之前为 null */
  readonly item: Atom<MusicTrack | null>;
  readonly info: TrackInfoService;
  readonly about: Atom<InfoRead<MusicAbout>>;
}

const busy = ({ status }: InfoRead<unknown>) => status === 'idle' || status === 'loading';

/** 起播一首时的来源：有专辑的回到那张专辑，没有的按曲名搜索 */
export const onlineSongSource = ({ album, title }: MusicTrack) =>
  album?.ref
    ? onlineListSource({ kind: 'album', ref: album.ref, title: album.title })
    : onlineSearchSource(title);

/** 一首在线曲目的单曲页数据，随页面打开与释放 */
export function openOnlineSong(
  store: Store,
  ref: MusicRef,
  deps: SongDeps,
  host?: TrackInfoHost,
): OnlineSongSession {
  const key = onlineKey(ref);
  // 展示信息表每次写入都会替换，先取出这一首，其他曲目更新时不重算
  const known = atom((get) => get(onlineTracksAtom).get(key));
  const address = deps.online.address(ref);
  const track = atom((get): Track | null => {
    const item = get(known);
    const path = get(address);
    if (!item || !path) return null;
    const bare = bareTrack({ handle: path, path, absolutePath: path, title: item.title });
    return withOnlineTrack(bare, new Map([[key, item]]));
  });
  const info = startTrackInfo(
    store,
    {
      track,
      active: deps.active,
      facts: (target) => deps.online.facts(target),
      plays: (target) => deps.online.plays(target),
      videoFormat: (target) => deps.online.videoFormat(target),
      about: (target) => deps.online.about(target),
    },
    host,
  );
  const sound = deps.sound(track, deps.active);
  const lyrics = deps.lyrics(track, deps.active);
  const about = atom((get) => get(info.state).about);

  deps.online.want(ref);

  return {
    phase: atom((get) => {
      const item = get(known);
      if (item === null) return 'missing';
      if (item && get(address)) return 'ready';
      return get(deps.online.offline) ? 'offline' : 'loading';
    }),
    item: atom((get) => get(known) ?? null),
    info,
    sound: sound.sound,
    lyrics: lyrics.state,
    about,
    settled: atom((get) => {
      const { facts, plays } = get(info.state);
      const words = get(lyrics.state);
      return (
        ![facts, plays, get(about)].some(busy) &&
        words.status !== 'idle' &&
        !(words.status === 'loading' && words.stage === 'local')
      );
    }),
    dispose() {
      info.dispose();
      sound.dispose();
      lyrics.dispose();
    },
  };
}
