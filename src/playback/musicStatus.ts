import { atom, type Atom } from 'jotai/vanilla';
import { defineLocalPref, ON_OFF, type PrefStorage } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';
import type { MusicStatus } from '../server/musicProtocol.ts';
import type { MusicClient } from './musicClient.ts';

/**
 * 在线音乐状态的读取进度：`unknown` 是第一次读还没答回（界面不该拿它当「连不上」显示）；
 * `failed` 是从来没读到过（多是后端没连上）；读到过再失败保留上一次的值
 */
export type MusicStatusRead =
  | { readonly status: 'unknown' }
  | { readonly status: 'failed' }
  | { readonly status: 'ready'; readonly music: MusicStatus };

export interface MusicStatusService {
  readonly state: Atom<MusicStatusRead>;
  /** 重读一次；之前发出、还没答的读作废。读失败时保留上一次的状态 */
  refresh(): void;
  /** 设置的写操作答回的状态直接换上，并作废在途的读 */
  apply(status: MusicStatus): void;
  /** 「暂不可用」的重试：后端断开时先重连，不论连没连上都再重读一次 */
  reconnect(): Promise<void>;
  dispose(): void;
}

export const MUSIC_SOURCES_KEY = 'default-theme.music-sources.v1';

/**
 * 有没有在线音乐的来源，每次读到状态时记下，启动时同步读出。没记过时按有来源处理：在线入口照旧出现，
 * 直到第一次读到状态
 */
const SOURCES = defineLocalPref<boolean>({
  key: MUSIC_SOURCES_KEY,
  fallback: true,
  ...ON_OFF,
});

/**
 * 在线音乐的入口出不出现：侧边栏的收藏、搜索的在线范围等。只管出不出现，能不能用仍看 `MusicStatusRead`
 */
export const musicSourcesAtom: Atom<boolean> = SOURCES.atom;

const FAVORABLE = atom<ReadonlySet<MusicPlatform>>(new Set<MusicPlatform>(['wy']));

/**
 * 能收藏的平台：收藏按 ID 重建曲目，只有声明能重取曲目的平台才能收。读到状态之前只认网易云。
 * 已收藏的不论平台都能取消
 */
export const favorablePlatformsAtom: Atom<ReadonlySet<MusicPlatform>> = atom((get) =>
  get(FAVORABLE),
);

const DOWNLOADABLE = atom<ReadonlySet<MusicPlatform>>(new Set<MusicPlatform>());

/** 支持下载的平台：只包含已安装、可用且声明了 `download` 能力的来源包 */
export const downloadablePlatformsAtom: Atom<ReadonlySet<MusicPlatform>> = atom((get) =>
  get(DOWNLOADABLE),
);

/** 有平台可用，或装了网易云组件、lxserver 组件，或保存过自建 lxserver 的连接 */
const hasSource = (music: MusicStatus) =>
  music.platforms.length > 0 || music.ncm !== 'missing' || music.lx !== 'unconfigured';

/**
 * 后端的在线音乐状态（平台、登录、解灰），整页一份；用到的界面显示时各自要一次重读，不轮询
 * `port` 是本地后端的端口：每次连上都重读一次，`musicSourcesAtom` 因此在启动后就校正；给 null 时不跟。
 * `reconnect` 由装配层给：后端连着时什么也不做，断开时让它重新接上或另起一个
 */
export function startMusicStatus(
  store: Store,
  client: Pick<MusicClient, 'status'>,
  port: Atom<number | null> | null,
  reconnect: () => Promise<void>,
  storage?: PrefStorage | null,
): MusicStatusService {
  const state = atom<MusicStatusRead>({ status: 'unknown' });
  const lifetime = new AbortController();
  let latest = 0;
  SOURCES.load(store, storage);
  function settle(music: MusicStatus) {
    store.set(state, { status: 'ready', music });
    SOURCES.set(store, hasSource(music), storage);
    const favorable = music.sources.filter((source) => source.capabilities.tracks);
    store.set(FAVORABLE, new Set(favorable.map((source) => source.platform)));
    const downloadable = music.sources.filter(
      (source) => !source.unavailable && source.capabilities.download === true,
    );
    store.set(DOWNLOADABLE, new Set(downloadable.map((source) => source.platform)));
  }
  function refresh() {
    if (lifetime.signal.aborted) return;
    const mine = ++latest;
    void client.status({ signal: lifetime.signal }).then(
      (music) => {
        if (mine === latest) settle(music);
      },
      () => {
        if (mine === latest && store.get(state).status === 'unknown')
          store.set(state, { status: 'failed' });
      },
    );
  }
  const connected = () => {
    if (port && store.get(port) !== null) refresh();
  };
  const stop = port ? store.sub(port, connected) : undefined;
  connected();
  return {
    state,
    refresh,
    async reconnect() {
      await reconnect().catch(() => {});
      refresh();
    },
    apply(music) {
      if (lifetime.signal.aborted) return;
      latest += 1;
      settle(music);
    },
    dispose() {
      stop?.();
      lifetime.abort();
    },
  };
}

export const musicStatusKey = serviceKey<MusicStatusService>('musicStatus');
