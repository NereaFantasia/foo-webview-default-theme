import { atom, type Atom } from 'jotai/vanilla';
import { choiceCodec, defineLocalPref } from '../../../kit/localPref.ts';
import { serviceKey } from '../../../kit/serviceKey.ts';
import type { Store } from '../../../kit/store.ts';
import type { MusicClient } from '../../../playback/musicClient.ts';
import type { MusicStatusService } from '../../../playback/musicStatus.ts';
import { preferredFirst, PREFERRED_PLATFORM } from '../../../playback/preferredPlatform.ts';
import type { MusicLxSource } from '../../../server/musicLxSources.ts';
import { MUSIC_PLATFORMS, type MusicPlatform } from '../../../server/musicObjects.ts';
import {
  MUSIC_SEARCH_KINDS,
  type MusicSearchKind,
  type MusicStatusSource,
} from '../../../server/musicProtocol.ts';
import { ONLINE_PLATFORM } from './onlineSearch.ts';

/** 上次选择的在线检索来源，没有选过或之后更改了首选平台时为 null；记住的来源当前不可用时临时换用其他平台，不覆盖持久化配置 */
export const ONLINE_SOURCE_PREF = defineLocalPref<MusicPlatform | null>({
  key: 'default-theme.online-source.v1',
  fallback: null,
  parse: choiceCodec(MUSIC_PLATFORMS).parse,
  format: (value) => value ?? '',
});

const TRACKS_ONLY: readonly MusicSearchKind[] = ['track'];

/** 在线检索来源选项 */
export interface OnlineSourceOption {
  readonly platform: MusicPlatform;
  /** 平台此刻用不了，或由托管的 lxserver 提供、却没有一个启用的音源支持它时为 false，呈现为禁用项 */
  readonly available: boolean;
  /** 这个平台能搜的种类 */
  readonly kinds: readonly MusicSearchKind[];
  /** 来源包给的平台 LOGO；没有时为 null */
  readonly logo: string | null;
  /** 曲目本身是视频：搜索结果排成视频卡 */
  readonly videos: boolean;
}

/**
 * 计算在线检索来源选项列表
 * 默认平台始终排第一、可选；它没装时也列出，四类都能搜，搜的时候再提示下载。后端未就绪时只有默认平台。
 * 托管的音源清单读不到（自建服务、请求中或失败）时，lxserver 提供的平台都可选
 */
export function onlineSourceOptions(
  offered: readonly MusicStatusSource[] | null,
  sources: readonly MusicLxSource[] | null,
): readonly OnlineSourceOption[] {
  const own = offered?.find((source) => source.platform === ONLINE_PLATFORM);
  const options: OnlineSourceOption[] = [
    {
      platform: ONLINE_PLATFORM,
      available: true,
      kinds: own?.capabilities.search ?? MUSIC_SEARCH_KINDS,
      logo: own?.brand?.logo ?? null,
      videos: own?.capabilities.videos === true,
    },
  ];
  for (const platform of MUSIC_PLATFORMS) {
    const found = offered?.find((source) => source.platform === platform);
    if (!found || platform === ONLINE_PLATFORM || found.capabilities.search.length === 0) continue;
    const { module, capabilities } = found;
    options.push({
      platform,
      available:
        !found.unavailable &&
        (module !== 'lxserver' ||
          sources === null ||
          sources.some((source) => source.enabled && source.platforms.includes(platform))),
      kinds: capabilities.search,
      logo: found.brand?.logo ?? null,
      videos: capabilities.videos === true,
    });
  }
  return options;
}

export interface OnlineSources {
  /** 来源菜单选项列表；单一来源时前端收起下拉 */
  readonly options: Atom<readonly OnlineSourceOption[]>;
  /**
   * 当前生效的检索平台：上次选择的来源，没有选过或当前不可用时用首选平台，再次取第一家已安装的可用平台。
   * 一家都没有时为默认平台
   */
  readonly selected: Atom<MusicPlatform>;
  /** 当前检索平台能搜的种类 */
  readonly kinds: Atom<readonly MusicSearchKind[]>;
  /** 当前检索平台的曲目是视频 */
  readonly videos: Atom<boolean>;
  /** 切换检索平台并持久化；忽略不可用或已选中的项 */
  choose(platform: MusicPlatform): void;
  /** 返回结果页时换回离开时的平台。没有选过来源时不换，仍用首选平台 */
  restore(platform: MusicPlatform): void;
  /** 重新拉取托管音源清单，供后端就绪或音源配置变更时同步 */
  refresh(): void;
  dispose(): void;
}

export interface OnlineSourcesDeps {
  readonly status: Pick<MusicStatusService, 'state'>;
  readonly client: Pick<MusicClient, 'lxSources'>;
}

/**
 * 管理在线检索平台选项与用户偏好
 * 结合后端状态与音源清单计算可用平台，支持代数丢弃过期响应，持久化选中项
 */
export function startOnlineSources(store: Store, deps: OnlineSourcesDeps): OnlineSources {
  const lifetime = new AbortController();
  const sources = atom<readonly MusicLxSource[] | null>(null);
  let latest = 0;
  ONLINE_SOURCE_PREF.load(store);

  const options = atom((get) => {
    const read = get(deps.status.state);
    if (read.status !== 'ready') return onlineSourceOptions(null, null);
    return onlineSourceOptions(read.music.sources, read.music.lxHosted ? get(sources) : null);
  });
  const selected = atom((get) => {
    const remembered = get(ONLINE_SOURCE_PREF.atom);
    const preferred = get(PREFERRED_PLATFORM.atom);
    const read = get(deps.status.state);
    // 状态就绪前先沿用偏好记录，避免首屏向默认平台发送冗余请求后又因配置变更重搜
    if (read.status === 'unknown') return remembered ?? preferred ?? ONLINE_PLATFORM;
    const usable = get(options).filter((option) => option.available);
    if (remembered && usable.some((option) => option.platform === remembered)) return remembered;
    // 默认平台没装时也在选项里，不能当作已安装
    const installed = usable.filter(
      ({ platform }) => read.status === 'ready' && read.music.platforms.includes(platform),
    );
    const [first] = preferredFirst(installed, preferred, (option) => option.platform);
    return first?.platform ?? ONLINE_PLATFORM;
  });

  function refresh() {
    if (lifetime.signal.aborted) return;
    const mine = ++latest;
    const read = store.get(deps.status.state);
    if (read.status !== 'ready' || !read.music.lxHosted) {
      store.set(sources, null);
      return;
    }
    void deps.client.lxSources({ signal: lifetime.signal }).then(
      (list) => {
        if (mine === latest) store.set(sources, list);
      },
      () => {
        if (mine === latest) store.set(sources, null);
      },
    );
  }
  const stops = [
    store.sub(deps.status.state, refresh),
    // 以最近一次指定的平台为准：更改首选平台后，不再沿用之前选择的来源
    store.sub(PREFERRED_PLATFORM.atom, () => ONLINE_SOURCE_PREF.set(store, null)),
  ];
  refresh();

  // 状态读到之前，沿用偏好里的非默认平台时还不知道它能搜什么，先只搜曲目
  const kinds = atom((get) => {
    const platform = get(selected);
    const found = get(options).find((option) => option.platform === platform);
    return found?.kinds ?? TRACKS_ONLY;
  });
  const videos = atom((get) => {
    const platform = get(selected);
    return get(options).some((option) => option.platform === platform && option.videos);
  });

  function choose(platform: MusicPlatform) {
    if (!store.get(options).some((option) => option.platform === platform && option.available))
      return;
    ONLINE_SOURCE_PREF.set(store, platform);
  }

  return {
    options,
    selected,
    kinds,
    videos,
    choose,
    restore(platform) {
      if (store.get(ONLINE_SOURCE_PREF.atom)) choose(platform);
    },
    refresh,
    dispose() {
      for (const stop of stops) stop();
      lifetime.abort();
    },
  };
}

export const onlineSourcesKey = serviceKey<OnlineSources>('onlineSources');
