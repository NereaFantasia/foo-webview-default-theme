import { atom, createStore } from 'jotai/vanilla';
import { bindService, type ServiceBinding } from '../../src/kit/serviceKey.ts';
import { elsewhereKey, startElsewhere } from '../../src/playback/elsewhere.ts';
import {
  startElsewhereMatches,
  type ElsewhereMatches,
} from '../../src/playback/elsewhereMatches.ts';
import { startMusicClient, type MusicClient } from '../../src/playback/musicClient.ts';
import type { MusicStatusRead } from '../../src/playback/musicStatus.ts';
import type { MusicPlatform, MusicRef } from '../../src/server/musicObjects.ts';
import type { MusicStatusSource } from '../../src/server/musicProtocol.ts';
import { musicStatusSources } from './music.ts';

/** 没有存着任何结论，每次都重新找 */
export const noMatches = (): ElsewhereMatches =>
  startElsewhereMatches({ request: () => Promise.reject(new Error('没有后端')) });

/** 没有别的平台可查的跨平台查找：什么都找不到，也不发请求 */
export function idleElsewhere(): ServiceBinding {
  return bindService(
    elsewhereKey,
    startElsewhere(createStore(), {
      client: startMusicClient({ request: () => new Promise(() => {}) }),
      matches: noMatches(),
      status: { state: atom<MusicStatusRead>({ status: 'unknown' }) },
    }),
  );
}

/** 这几个平台都能搜索、有专辑页与艺人页，能力照网易云的来源 */
export function ableSources(...platforms: MusicPlatform[]): MusicStatusSource[] {
  const [able] = musicStatusSources(['wy']);
  return platforms.map((platform) => ({ ...able!, platform }));
}

export interface SearchAsked {
  readonly platform: MusicPlatform;
  readonly kind: string;
  readonly query: string;
}

/** 取一张列表或一页艺人专辑的请求 */
export interface PageAsked {
  readonly kind?: string;
  readonly ref: MusicRef;
}

/**
 * 真实的音乐客户端，只替换发往后端的请求：`search` 答一次搜索的各项，抛错时这次搜索失败；`pages` 按路径答
 * 其余请求
 */
export function searchClient(
  search: (asked: SearchAsked) => readonly unknown[] | Promise<readonly unknown[]>,
  pages: Readonly<Record<string, (body: PageAsked) => unknown>> = {},
): { readonly client: MusicClient; readonly asked: SearchAsked[] } {
  const asked: SearchAsked[] = [];
  const client = startMusicClient({
    request: async (path, body) => {
      if (path !== '/music/search')
        return { protocol: 1, success: true, data: pages[path]?.(body as PageAsked) };
      const input = body as SearchAsked;
      asked.push(input);
      return { protocol: 1, success: true, data: pageOf(await search(input)) };
    },
  });
  return { client, asked };
}

export const pageOf = (items: readonly unknown[]) => ({
  items,
  nextCursor: null,
  total: items.length,
  discardedCount: 0,
});
