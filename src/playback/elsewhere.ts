import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  MUSIC_PLATFORMS,
  type MusicAlbum,
  type MusicArtist,
  type MusicArtistCredit,
  type MusicPlatform,
  type MusicRef,
  type MusicTrack,
} from '../server/musicObjects.ts';
import { statusSource, type MusicStatusSource } from '../server/musicProtocol.ts';
import { MusicClientError, type MusicClient } from './musicClient.ts';
import type { ElsewhereMatches } from './elsewhereMatches.ts';
import { ELSEWHERE_HIDDEN, ELSEWHERE_SHOWN } from './elsewherePref.ts';
import type { MusicStatusService } from './musicStatus.ts';
import { onlineKey } from './onlineTracks.ts';
import { preferredFirst, PREFERRED_PLATFORM } from './preferredPlatform.ts';
import {
  bareName,
  sameAlbumTitle,
  sameRelease,
  sameWork,
  shareArtist,
  shareName,
  translatedWork,
} from '../track/sameRecording.ts';

/** 同时向平台发出的查找数，多了会触发平台的频率限制 */
const PARALLEL = 2;
/** 曲名是译名的那份，只在搜索结果的前几条里认 */
const TRANSLATED_WITHIN = 3;
/** 平台提示请求频繁后，这里停多久再向它要，毫秒；用户自己的搜索不受影响 */
const REST_MS = 60_000;
/** 找到的最多留这么多首；重找时后端多半有缓存 */
const KEPT_FOUND = 500;
/** 补进页面的内容留最近几处的，后退、前进回来时直接显示 */
const KEPT_FILLS = 8;

/** 别的平台上的一首与它在那边的名次，名次从 0 起 */
export interface RankedTrack {
  readonly track: MusicTrack;
  readonly rank: number;
}

/** 补进一处页面的别的平台上的内容，各处只用其中一项 */
export interface Supplement {
  readonly tracks?: readonly MusicTrack[];
  readonly ranked?: readonly RankedTrack[];
  readonly albums?: readonly MusicAlbum[];
  /** 有平台没能查完，下次打开这一处时重取 */
  readonly partial?: boolean;
}

type SuppliedKind = 'track' | 'album' | 'artist';

/** 这个来源能查找这一种对象，并有它的页面；曲目看的是专辑页。曲目本身是视频的平台不算 */
const supplies = ({ unavailable, capabilities }: MusicStatusSource, kind: SuppliedKind) =>
  !unavailable &&
  !capabilities.videos &&
  capabilities.search.includes(kind) &&
  capabilities.lists.includes(kind === 'track' ? 'album' : kind);

/** 能给其他平台的页面补内容的平台，次序照 `MUSIC_PLATFORMS` */
export const supplyingPlatforms = (sources: readonly MusicStatusSource[]) =>
  MUSIC_PLATFORMS.filter((platform) =>
    sources.some((source) => source.platform === platform && supplies(source, 'track')),
  );

/** 在别的平台上找同一首曲目、同一张专辑 */
export interface ElsewhereService {
  /**
   * `from` 以外能查找这一种对象并有它的页面的平台，首选平台在前；曲目看的是专辑页。
   * 曲目本身是视频的平台不参与：不在内，`from` 是它时为空
   */
  platforms(from: MusicPlatform, kind?: SuppliedKind): readonly MusicPlatform[];
  /** `platforms` 里用户在设置中允许的几个，页面自动列出的内容只取这些平台的 */
  listed(from: MusicPlatform, kind?: SuppliedKind): readonly MusicPlatform[];
  /**
   * `track` 在 `platform` 上的同一首；没有时为 null，请求失败时拒绝。不用存着的结论，
   * 同时要同一首的合并成一次
   */
  find(track: MusicTrack, platform: MusicPlatform): Promise<MusicTrack | null>;
  /** `album` 在 `platform` 上的同一张；没有时为 null，请求失败时拒绝 */
  findAlbum(album: MusicAlbum, platform: MusicPlatform): Promise<MusicAlbum | null>;
  /** 存取核对的结论。认艺人要比对他的作品，由艺人页自己查找，经它存下 */
  readonly recall: ElsewhereMatches['recall'];
  /** `platform` 上名字或别名是 `name` 的艺人，次序照平台，排在最前的是大家说的那一位 */
  artists(name: string, platform: MusicPlatform): Promise<readonly MusicArtist[]>;
  /** `want` 要过的曲目在别的平台上能播放的那份，键见 `onlineKey`；还没找到与都没有的不在内 */
  readonly found: Atom<ReadonlyMap<string, MusicTrack>>;
  /** 行显示出来时调用，答放手函数。依次到各平台查找，找到一家就停；排队期间都放手了就不再查找 */
  want(track: MusicTrack): () => void;
  /**
   * 逐首到 `platform` 核对，答那里没有或无版权的，凑满 `limit` 首就停。查找失败的不算没有；
   * 一首都没有答出来又有失败的时拒绝
   */
  lacking(
    candidates: readonly MusicTrack[],
    platform: MusicPlatform,
    limit: number,
    signal: AbortSignal,
  ): Promise<readonly MusicTrack[]>;
  /** 同 `lacking`，核对的是专辑 */
  lackingAlbums(
    candidates: readonly MusicAlbum[],
    platform: MusicPlatform,
    limit: number,
    signal: AbortSignal,
  ): Promise<readonly MusicAlbum[]>;
  /** 取要补进一处页面的内容，记在 `key` 下。取全了的不重取，失败的不记。答放手函数，没取完时中止 */
  fill(key: string, load: (signal: AbortSignal) => Promise<Supplement>): () => void;
  /** `fill` 按键记下的内容 */
  readonly fills: Atom<ReadonlyMap<string, Supplement>>;
  dispose(): void;
}

/**
 * 按名字找一首歌或一张专辑时依次用的查询词：先配艺人的本名，再配他的一个别名，因为平台可能只按其中一个收录。
 * 几位艺人一起搜时，各平台对客串艺人的写法不同，容易搜不到，所以只取第一位
 */
function searchQueries(title: string, artist: MusicArtistCredit | undefined): readonly string[] {
  const names = artist ? [bareName(artist.name), ...(artist.aliases ?? [])] : [''];
  return [...new Set(names)].slice(0, 2).map((name) => `${title} ${name}`.trim());
}

export function startElsewhere(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'search' | 'tracks'>;
    readonly matches: ElsewhereMatches;
    readonly status: Pick<MusicStatusService, 'state'>;
  },
): ElsewhereService {
  const lifetime = new AbortController();
  const asking = new Map<string, Promise<MusicTrack | null>>();
  const found = atom<ReadonlyMap<string, MusicTrack>>(new Map());
  const fills = atom<ReadonlyMap<string, Supplement>>(new Map());
  const wanted = new Map<
    string,
    { readonly track: MusicTrack; holders: number; looking: boolean }
  >();
  /** 各平台要停到什么时候，毫秒时间戳 */
  const resting = new Map<MusicPlatform, number>();
  const queue: (() => void)[] = [];
  let running = 0;

  async function inTurn<T>(run: () => Promise<T>): Promise<T> {
    if (running < PARALLEL) running += 1;
    else await new Promise<void>((go) => queue.push(go));
    try {
      return await run();
    } finally {
      const next = queue.shift();
      if (next) next();
      else running -= 1;
    }
  }

  function platforms(from: MusicPlatform, kind: SuppliedKind = 'track'): readonly MusicPlatform[] {
    const read = store.get(deps.status.state);
    if (read.status !== 'ready' || statusSource(read.music, from)?.capabilities.videos) return [];
    const able = MUSIC_PLATFORMS.filter((platform) => {
      const source = statusSource(read.music, platform);
      return platform !== from && !!source && supplies(source, kind);
    });
    return preferredFirst(able, store.get(PREFERRED_PLATFORM.atom), (platform) => platform);
  }

  function listed(from: MusicPlatform, kind?: SuppliedKind): readonly MusicPlatform[] {
    if (!store.get(ELSEWHERE_SHOWN.atom)) return [];
    const hidden = store.get(ELSEWHERE_HIDDEN.atom);
    return platforms(from, kind).filter((platform) => !hidden.includes(platform));
  }

  async function search<K extends SuppliedKind>(platform: MusicPlatform, kind: K, query: string) {
    if (Date.now() < (resting.get(platform) ?? 0)) throw new MusicClientError('rate-limited');
    try {
      const input = { platform, kind, query, cursor: null };
      return (await deps.client.search(input, { signal: lifetime.signal })).items;
    } catch (error) {
      if (error instanceof MusicClientError && error.code === 'rate-limited')
        resting.set(platform, Date.now() + REST_MS);
      throw error;
    }
  }

  async function artists(name: string, platform: MusicPlatform): Promise<readonly MusicArtist[]> {
    const query = bareName(name);
    const found = await search(platform, 'artist', query);
    return found.filter((item) => shareArtist([{ name: query }], [item]));
  }

  /**
   * 两组署名里有一位是同一个人。只靠别名对上时，拿这个名字到别名所在的平台搜艺人，排在最前的是他才算：
   * 有的账号把别人的名字填成自己的别名
   */
  async function sameCredits(
    a: readonly MusicArtistCredit[],
    b: readonly MusicArtistCredit[],
  ): Promise<boolean> {
    if (shareName(a, b)) return true;
    for (const [holders, others] of [
      [a, b],
      [b, a],
    ] as const)
      for (const { ref, aliases = [] } of holders) {
        const claimed = others.find((other) =>
          shareName(
            [other],
            aliases.map((name) => ({ name })),
          ),
        );
        if (!ref || !claimed) continue;
        const [first] = await artists(claimed.name, ref.platform);
        if (first?.ref.id === ref.id) return true;
      }
    return false;
  }

  function findTrack(
    track: MusicTrack,
    platform: MusicPlatform,
    needed: () => boolean = () => true,
  ): Promise<MusicTrack | null> {
    return inTurn(async () => {
      for (const query of searchQueries(track.title, track.artists[0])) {
        if (!needed()) throw new Error('不再需要这次查找');
        const items = await search(platform, 'track', query);
        const alike = [
          ...items.filter((item) => sameWork(track, item)),
          ...items.slice(0, TRANSLATED_WITHIN).filter((item) => translatedWork(track, item)),
        ];
        for (const item of alike) if (await sameCredits(track.artists, item.artists)) return item;
      }
      return null;
    });
  }

  /**
   * 先用存着的结论，`fresh` 时不用。`needed` 在每次搜索前问一次，答 false 时不搜，按失败处理。
   * 同时要同一首的合并成一次
   */
  function ask(
    track: MusicTrack,
    platform: MusicPlatform,
    { needed, fresh = false }: { readonly needed?: () => boolean; readonly fresh?: boolean },
  ): Promise<MusicTrack | null> {
    const { ref, releaseDate = null } = track;
    const key = JSON.stringify([platform, onlineKey(ref), fresh]);
    const pending = asking.get(key);
    if (pending) return pending;
    const asked = deps.matches.recall(
      { kind: 'track', ref, platform, fresh, releaseDate },
      {
        // 按 ID 重取：能否播放会变，下架的也答不出来
        open: async ({ id }) => {
          const input = { platform, ids: [id] };
          const [item] = await deps.client.tracks(input, { signal: lifetime.signal });
          return item ?? null;
        },
        look: () => findTrack(track, platform, needed),
        refOf: (item) => item.ref,
      },
    );
    asking.set(key, asked);
    const settled = () => asking.delete(key);
    asked.then(settled, settled);
    return asked;
  }

  function findAlbum(
    album: MusicAlbum,
    platform: MusicPlatform,
    needed: () => boolean = () => true,
  ): Promise<MusicAlbum | null> {
    return inTurn(async () => {
      for (const query of searchQueries(album.title, album.artists[0])) {
        if (!needed()) throw new Error('不再需要这次查找');
        const items = await search(platform, 'album', query);
        // 标题完全相同的优先，没有时再看只是写法不同的
        for (const same of [sameAlbumTitle, sameRelease])
          for (const item of items)
            if (same(album, item) && (await sameCredits(album.artists, item.artists))) return item;
      }
      return null;
    });
  }

  /** 逐项核对，留下 `missing` 答真的，凑满 `limit` 项就停。核对失败的不留；一项都没留下又有失败的时拒绝 */
  async function keepMissing<T>(
    candidates: readonly T[],
    missing: (item: T) => Promise<boolean>,
    limit: number,
    signal: AbortSignal,
  ): Promise<readonly T[]> {
    const rows: T[] = [];
    let failed = false;
    for (let at = 0; at < candidates.length && rows.length < limit; at += PARALLEL) {
      const batch = candidates.slice(at, at + PARALLEL);
      const answers = await Promise.all(
        batch.map((item) =>
          missing(item).catch(() => {
            failed = true;
            return false;
          }),
        ),
      );
      signal.throwIfAborted();
      rows.push(...batch.filter((_, index) => answers[index]));
    }
    if (failed && !rows.length) throw new Error('没能核对');
    return rows.slice(0, limit);
  }

  async function look(key: string, item: { track: MusicTrack; holders: number; looking: boolean }) {
    if (item.looking || store.get(found).has(key)) return;
    item.looking = true;
    for (const platform of listed(item.track.ref.platform)) {
      if (!item.holders || lifetime.signal.aborted) break;
      const track = await ask(item.track, platform, { needed: () => item.holders > 0 }).catch(
        () => null,
      );
      if (!track || track.access === 'unavailable') continue;
      if (!lifetime.signal.aborted)
        store.set(found, new Map([...store.get(found), [key, track] as const].slice(-KEPT_FOUND)));
      break;
    }
    item.looking = false;
    if (!item.holders) wanted.delete(key);
  }
  const lookAgain = () => {
    for (const [key, item] of wanted) void look(key, item);
  };

  const stops = [
    // 平台的状态常比页面晚到，也会随登录与安装变
    store.sub(deps.status.state, lookAgain),
    ...[PREFERRED_PLATFORM.atom, ELSEWHERE_SHOWN.atom, ELSEWHERE_HIDDEN.atom].map((pref) =>
      store.sub(pref, () => {
        store.set(found, new Map());
        lookAgain();
      }),
    ),
  ];

  return {
    platforms,
    listed,
    find: (track, platform) => ask(track, platform, { fresh: true }),
    findAlbum: (album, platform) => findAlbum(album, platform),
    recall: deps.matches.recall,
    artists,
    found,
    want(track) {
      const key = onlineKey(track.ref);
      const item = wanted.get(key) ?? { track, holders: 0, looking: false };
      wanted.set(key, item);
      item.holders += 1;
      void look(key, item);
      return () => {
        item.holders -= 1;
        if (!item.holders && !item.looking) wanted.delete(key);
      };
    },
    lacking: (candidates, platform, limit, signal) =>
      keepMissing(
        candidates,
        async (track) => {
          const own = await ask(track, platform, { needed: () => !signal.aborted });
          return !own || own.access === 'unavailable';
        },
        limit,
        signal,
      ),
    lackingAlbums: (candidates, platform, limit, signal) =>
      keepMissing(
        candidates,
        async (album) => {
          const { ref, releaseDate } = album;
          // 只问有没有，不用取那张专辑
          const same = await deps.matches.recall<MusicRef>(
            { kind: 'album', ref, platform, releaseDate },
            {
              open: async (found) => found,
              look: async () =>
                (await findAlbum(album, platform, () => !signal.aborted))?.ref ?? null,
              refOf: (found) => found,
            },
          );
          return !same;
        },
        limit,
        signal,
      ),
    fill(key, load) {
      const last = store.get(fills).get(key);
      if (last && !last.partial) return () => {};
      const control = new AbortController();
      const { signal } = control;
      load(signal).then(
        (supplement) => {
          if (signal.aborted || lifetime.signal.aborted) return;
          const kept = [...store.get(fills), [key, supplement] as const];
          store.set(fills, new Map(kept.slice(-KEPT_FILLS)));
        },
        () => {},
      );
      return () => control.abort();
    },
    fills,
    dispose() {
      for (const stop of stops) stop();
      lifetime.abort();
    },
  };
}

export const elsewhereKey = serviceKey<ElsewhereService>('elsewhere');
