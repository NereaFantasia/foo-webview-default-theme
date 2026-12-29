import { atom, type Atom } from 'jotai/vanilla';
import { defineLocalPref, recordOf, type PrefStorage } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  readMusicAccountProfile,
  type MusicAccountLocale,
  type MusicAccountProfile,
} from '../server/musicAccount.ts';
import { MUSIC_PLATFORMS, type MusicPlatform } from '../server/musicObjects.ts';
import { statusSource } from '../server/musicProtocol.ts';
import { MusicClientError, type MusicClient } from './musicClient.ts';
import type { MusicStatusService } from './musicStatus.ts';

/** `unsupported`：提供这个平台的包不给资料，账号卡只有卡头 */
export type AccountProfileState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'unsupported' }
  | { readonly status: 'ready'; readonly profile: MusicAccountProfile };

export interface AccountProfilesService {
  /** 这个平台的资料；同一个平台每次答同一个原子 */
  profile(platform: MusicPlatform): Atom<AccountProfileState>;
  /** 向后端重取，期间先出上次的资料；在途的取被作废。取不到时有上次的资料就照旧显示 */
  refresh(platform: MusicPlatform, locale: MusicAccountLocale): void;
  /** 签到等操作答回的新资料直接换上，并作废在途的取 */
  apply(platform: MusicPlatform, profile: MusicAccountProfile): void;
  dispose(): void;
}

export const ACCOUNT_PROFILES_KEY = 'default-theme.account-profiles.v1';

/**
 * 各平台上次取到的资料，只在本机，下次打开账号卡时先出。资料里是头像与背景的地址、昵称、等级、
 * 数据、任务与账号 ID，没有登录凭据。读出时逐个平台校验，读不出的平台当没有
 */
const SAVED = defineLocalPref<ReadonlyMap<MusicPlatform, MusicAccountProfile>>({
  key: ACCOUNT_PROFILES_KEY,
  fallback: new Map(),
  parse(raw) {
    let saved: Readonly<Record<string, unknown>>;
    try {
      saved = recordOf(JSON.parse(raw));
    } catch {
      return undefined;
    }
    return new Map(
      MUSIC_PLATFORMS.flatMap((platform) => {
        const profile = readMusicAccountProfile(saved[platform]);
        return profile ? [[platform, profile] as const] : [];
      }),
    );
  },
  format: (value) => JSON.stringify(Object.fromEntries(value)),
});

/**
 * 这次启动里取的进展。`fresh` 是资料已在这次启动里取到或换过：存档里的资料要昵称与登录状态对得上才出，
 * 取到的照出
 */
interface Progress {
  readonly status: 'loading' | 'failed' | 'unsupported' | 'ready';
  readonly fresh: boolean;
}

/**
 * 登录账号的资料，按平台一份：上次的资料存在浏览器偏好里，打开账号卡时先出，同时后台重取，取到替换。
 * 登录状态里某个平台退出了登录，清掉它的资料与存档
 */
export function startAccountProfiles(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'accountProfile'>;
    readonly status: Pick<MusicStatusService, 'state'>;
    /** 缺省用页面的偏好存储；给 null 只在内存里记 */
    readonly storage?: PrefStorage | null;
  },
): AccountProfilesService {
  const { client, status, storage } = deps;
  SAVED.load(store, storage);
  const progress = atom<ReadonlyMap<MusicPlatform, Progress>>(new Map());
  const requests = new Map<MusicPlatform, AbortController>();
  const views = new Map<MusicPlatform, Atom<AccountProfileState>>();
  let disposed = false;

  const mark = (platform: MusicPlatform, next: Progress | null) => {
    const map = new Map(store.get(progress));
    if (next) map.set(platform, next);
    else map.delete(platform);
    store.set(progress, map);
  };
  const save = (platform: MusicPlatform, profile: MusicAccountProfile | null) => {
    const map = new Map(store.get(SAVED.atom));
    if (profile) map.set(platform, profile);
    else map.delete(platform);
    SAVED.set(store, map, storage);
  };
  /** 作废在途的取：撤销请求，晚到的应答认不出自己的控制器就丢掉 */
  const cancel = (platform: MusicPlatform) => {
    requests.get(platform)?.abort();
    requests.delete(platform);
  };

  function settle(platform: MusicPlatform, profile: MusicAccountProfile) {
    save(platform, profile);
    mark(platform, { status: 'ready', fresh: true });
  }

  // 退出登录时清掉：只认读到了状态、平台还在、账号为空的情形
  const signOut = () => {
    const read = store.get(status.state);
    if (read.status !== 'ready') return;
    for (const platform of store.get(SAVED.atom).keys()) {
      const source = statusSource(read.music, platform);
      if (!source || source.account) continue;
      cancel(platform);
      save(platform, null);
      mark(platform, null);
    }
  };
  const stop = store.sub(status.state, signOut);
  signOut();

  return {
    profile(platform) {
      let view = views.get(platform);
      if (!view) {
        view = atom((get): AccountProfileState => {
          const saved = get(SAVED.atom).get(platform);
          const state = get(progress).get(platform);
          const read = get(status.state);
          const account =
            read.status === 'ready' ? statusSource(read.music, platform)?.account : null;
          // 换了账号时存档里还是上一个账号的资料，不出，等新的
          const matches =
            state?.fresh ||
            !saved?.nickname ||
            !account?.nickname ||
            saved.nickname === account.nickname;
          if (saved && matches) return { status: 'ready', profile: saved };
          return { status: state && state.status !== 'ready' ? state.status : 'loading' };
        });
        views.set(platform, view);
      }
      return view;
    },
    refresh(platform, locale) {
      if (disposed) return;
      cancel(platform);
      const request = new AbortController();
      requests.set(platform, request);
      mark(platform, {
        status: 'loading',
        fresh: store.get(progress).get(platform)?.fresh ?? false,
      });
      client.accountProfile(platform, locale, { signal: request.signal }).then(
        (profile) => {
          if (requests.get(platform) !== request) return;
          requests.delete(platform);
          settle(platform, profile);
        },
        (error: unknown) => {
          if (requests.get(platform) !== request) return;
          requests.delete(platform);
          const fresh = store.get(progress).get(platform)?.fresh ?? false;
          const unsupported = error instanceof MusicClientError && error.code === 'unsupported';
          // 包不再给资料时存档也没用了；别的失败留着上次的资料
          if (unsupported) save(platform, null);
          mark(platform, { status: unsupported ? 'unsupported' : 'failed', fresh });
        },
      );
    },
    apply(platform, profile) {
      if (disposed) return;
      cancel(platform);
      settle(platform, profile);
    },
    dispose() {
      disposed = true;
      stop();
      for (const request of requests.values()) request.abort();
      requests.clear();
    },
  };
}

export const accountProfilesKey = serviceKey<AccountProfilesService>('accountProfiles');
