import type { MusicPlatform } from '../../src/server/musicObjects.ts';
import {
  artistAlbumsRequest,
  discoverRequest,
  empty,
  personalRequest,
  platformRequest,
  refRequest,
  single,
} from './musicRequests.ts';
import type { sourceFor } from './sourcePackages.ts';
import type { openUpstreamCache } from './upstreamCache.ts';

interface UpstreamReadsDeps {
  readonly replies: ReturnType<typeof openUpstreamCache>;
  /** 提供这个平台的包；没有时抛 `unsupported` */
  ownerOf(platform: MusicPlatform): NonNullable<ReturnType<typeof sourceFor>>;
  /** 这个平台登录的账号，没登录时为 null */
  accountOf(platform: MusicPlatform): string | null;
  /** 占住来源包做一次读取，卸载时中止 */
  hold<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T>;
}

/**
 * 答复存档的几类读取：推荐、搜索页的类别、艺人的专辑名单与曲目资料，存档过期或没有时才问来源包。
 * 几个请求共用一次取数，它不跟着某一个请求撤销，卸载时照样停下
 */
export function createUpstreamReads({ replies, ownerOf, accountOf, hold }: UpstreamReadsDeps) {
  const shared =
    <T>(read: (signal: AbortSignal) => Promise<T>) =>
    (signal: AbortSignal) =>
      hold((held) => read(AbortSignal.any([signal, held])));
  return {
    discover(body: unknown, signal: AbortSignal) {
      const { platform, input } = discoverRequest(body);
      const owned = ownerOf(platform);
      return replies.discover(
        platform,
        input,
        signal,
        shared((held) => owned.discover(input, held)),
      );
    },
    personal(body: unknown, signal: AbortSignal) {
      const { platform, input } = personalRequest(body);
      const owned = ownerOf(platform);
      return replies.personal(
        platform,
        accountOf(platform),
        input.kind,
        signal,
        shared((held) => owned.personal(input, held)),
      );
    },
    categories(body: unknown, signal: AbortSignal) {
      const { platform, rest } = platformRequest(body);
      empty(rest);
      const owned = ownerOf(platform);
      return replies.categories(
        platform,
        signal,
        shared((held) => owned.categories(held)),
      );
    },
    category(body: unknown, signal: AbortSignal) {
      const ref = refRequest(single(body, 'ref'));
      const owned = ownerOf(ref.platform);
      return replies.category(
        ref,
        signal,
        shared((held) => owned.category(ref, held)),
      );
    },
    'artist-albums'(body: unknown, signal: AbortSignal) {
      const input = artistAlbumsRequest(body);
      const owned = ownerOf(input.ref.platform);
      return replies.artistAlbums(
        input,
        signal,
        shared((held) => owned.artistAlbums(input, held)),
      );
    },
    facts(body: unknown, signal: AbortSignal) {
      const ref = refRequest(single(body, 'ref'));
      const owned = ownerOf(ref.platform);
      return replies.facts(
        ref,
        signal,
        shared((held) => owned.facts(ref, held)),
      );
    },
    about(body: unknown, signal: AbortSignal) {
      const ref = refRequest(single(body, 'ref'));
      const owned = ownerOf(ref.platform);
      return replies.about(
        ref,
        signal,
        shared((held) => owned.about(ref, held)),
      );
    },
  };
}
