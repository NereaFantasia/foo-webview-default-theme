import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../src/kit/localPref.ts';
import {
  ACCOUNT_PROFILES_KEY,
  startAccountProfiles,
} from '../../../src/playback/accountProfiles.ts';
import { MusicClientError } from '../../../src/playback/musicClient.ts';
import type { MusicStatusRead } from '../../../src/playback/musicStatus.ts';
import type { MusicAccountProfile } from '../../../src/server/musicAccount.ts';
import type { MusicStatus } from '../../../src/server/musicProtocol.ts';
import { ACCOUNT_PROFILE } from '../../fixtures/accountProfile.ts';
import { musicStatusSources } from '../../fixtures/music.ts';

const OLD: MusicAccountProfile = { ...ACCOUNT_PROFILE, meta: 'Lv.9' };
const NEW: MusicAccountProfile = { ...ACCOUNT_PROFILE, meta: 'Lv.10' };

/** 网易云登录着、昵称是 `nickname` 的状态；给 null 是退出了登录 */
function signedIn(nickname: string | null): MusicStatusRead {
  const music: MusicStatus = {
    platforms: ['wy'],
    sources: musicStatusSources(['wy'], nickname === null ? null : { nickname, vip: false }),
    ncm: 'loaded',
    lx: 'unconfigured',
    lxServer: null,
    lxHosted: false,
    unblock: false,
  };
  return { status: 'ready', music };
}

/** `saved` 是存档的原文；每次取资料交出一个由测试决定何时答回的应答 */
function setup(saved: string | null, nickname: string | null = ACCOUNT_PROFILE.nickname) {
  const items = new Map<string, string>();
  if (saved !== null) items.set(ACCOUNT_PROFILES_KEY, saved);
  const storage: PrefStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
  const store = createStore();
  const status = atom(signedIn(nickname));
  const replies: { resolve(value: MusicAccountProfile): void; reject(error: Error): void }[] = [];
  const service = startAccountProfiles(store, {
    client: {
      accountProfile: () =>
        new Promise<MusicAccountProfile>((resolve, reject) => {
          replies.push({ resolve, reject });
        }),
    },
    status: { state: status },
    storage,
  });
  const view = () => store.get(service.profile('wy'));
  const stored = () => JSON.parse(items.get(ACCOUNT_PROFILES_KEY) ?? '{}') as unknown;
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { store, status, service, replies, view, stored, flush };
}

describe('账号资料', () => {
  it('打开时先出上次存下的资料，后台取到新的再换上并存下', async () => {
    const { service, replies, view, stored, flush } = setup(JSON.stringify({ wy: OLD }));
    expect(view()).toEqual({ status: 'ready', profile: OLD });
    service.refresh('wy', 'zh-CN');
    expect(view()).toEqual({ status: 'ready', profile: OLD });
    replies[0]?.resolve(NEW);
    await flush();
    expect(view()).toEqual({ status: 'ready', profile: NEW });
    expect(stored()).toEqual({ wy: NEW });
  });

  it('没存过时先是载入中；取不到时有上次的资料照旧显示，没有就是失败，包不给资料时是不支持', async () => {
    const { service, replies, view, flush } = setup(null);
    service.refresh('wy', 'zh-CN');
    expect(view()).toEqual({ status: 'loading' });
    replies[0]?.reject(new Error('网络'));
    await flush();
    expect(view()).toEqual({ status: 'failed' });
    service.refresh('wy', 'zh-CN');
    replies[1]?.resolve(OLD);
    await flush();
    service.refresh('wy', 'zh-CN');
    replies[2]?.reject(new Error('网络'));
    await flush();
    expect(view()).toEqual({ status: 'ready', profile: OLD });
    service.refresh('wy', 'zh-CN');
    replies[3]?.reject(new MusicClientError('unsupported'));
    await flush();
    expect(view()).toEqual({ status: 'unsupported' });
  });

  it('晚到的旧应答不盖掉后发的取与签到答回的资料', async () => {
    const { service, replies, view, flush } = setup(null);
    service.refresh('wy', 'zh-CN');
    service.refresh('wy', 'en');
    replies[1]?.resolve(NEW);
    replies[0]?.resolve(OLD);
    await flush();
    expect(view()).toEqual({ status: 'ready', profile: NEW });
    service.refresh('wy', 'zh-CN');
    const checkedIn = { ...NEW, meta: 'Lv.11' };
    service.apply('wy', checkedIn);
    replies[2]?.resolve(OLD);
    await flush();
    expect(view()).toEqual({ status: 'ready', profile: checkedIn });
  });

  it('退出登录时清掉这个平台的资料与存档', async () => {
    const { store, status, view, stored, flush } = setup(JSON.stringify({ wy: OLD }));
    store.set(status, signedIn(null));
    await flush();
    expect(view()).toEqual({ status: 'loading' });
    expect(stored()).toEqual({});
  });

  it('存档里的昵称与登录状态对不上（换了账号）时不出，等取到的新资料；取到的不论昵称都出', async () => {
    const { service, replies, view, flush } = setup(JSON.stringify({ wy: OLD }), '另一个人');
    expect(view()).toEqual({ status: 'loading' });
    service.refresh('wy', 'zh-CN');
    replies[0]?.resolve(NEW);
    await flush();
    expect(view()).toEqual({ status: 'ready', profile: NEW });
  });

  it('存档读不出时当没存过；只有一个平台的资料读不出时其余照用', () => {
    expect(setup('{不是 JSON').view()).toEqual({ status: 'loading' });
    const partial = setup(JSON.stringify({ wy: { ...OLD, avatar: 'http://x.test/a.jpg' } }));
    expect(partial.view()).toEqual({ status: 'loading' });
    const other = setup(JSON.stringify({ wy: OLD, bl: { nickname: 1 } }));
    expect(other.view()).toEqual({ status: 'ready', profile: OLD });
  });
});
