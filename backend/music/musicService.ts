import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
  MUSIC_PROTOCOL,
  type MusicFailureCode,
  type MusicListRequest,
  type MusicListResult,
  type MusicReply,
  type MusicSearchKind,
  type MusicSearchRequest,
  type MusicSearchResult,
  type MusicStatus,
  type MusicTracksRequest,
} from '../../src/server/musicProtocol.ts';
import {
  MUSIC_PLATFORMS,
  type MusicPlatform,
  type MusicQuality,
  type MusicRef,
  type MusicTrack,
} from '../../src/server/musicObjects.ts';
import { readLocalFiles } from '../../src/server/localFiles.ts';
import { readMixAddress } from '../../src/server/onlineAddress.ts';
import { readMusicUninstallResult } from '../../src/server/musicUninstall.ts';
import { startFavoritesStore } from './favoritesStore.ts';
import { openAccountFavoriteSnapshots } from './accountFavoriteSnapshots.ts';
import { httpStatus, MusicError } from '../../src/server/musicError.ts';
import { readMusicPlayReport } from '../../src/server/musicPlayReport.ts';
import {
  accountFavoriteSavedRequest,
  accountFavoritesRequest,
  accountFavoriteWriteRequest,
  accountPlaylistWriteRequest,
  accountRequest,
  catalogRequest,
  downloadRequest,
  empty,
  favoriteListRequest,
  favoriteRemoveRequest,
  favoriteWriteRequest,
  listRequest,
  matchRequest,
  matchWriteRequest,
  savedListRequest,
  nameRequest,
  platformRequest,
  readBody,
  refRequest,
  videoRequest,
  resolveRequest,
  searchRequest,
  single,
  tracksRequest,
  uninstallRequest,
} from './musicRequests.ts';
import { startMusicStream } from './musicStream.ts';
import { createUpstreamReads } from './upstreamReads.ts';
import type { GainCache } from './m4aReplayGain.ts';
import { createSharedDownloads } from './sharedDownload.ts';
import { startComponentUninstall } from './componentUninstall.ts';
import { startInstalledSources, type SourcePackagesOptions } from './installedSources.ts';
import { forgetLegacy } from './legacyComponents.ts';
import {
  guarded,
  packageSources,
  packageStatus,
  sourceAction,
  sourceFor,
  type LoadedSource,
  type SourceHooks,
} from './sourcePackages.ts';
import { openListStore } from './listStore.ts';
import { openMatchStore } from './matchStore.ts';
import { startTrackDownloads } from './trackDownload.ts';
import { openTrackStore } from './trackStore.ts';
import { openUpstreamCache } from './upstreamCache.ts';
import { openUpstream } from './upstreamOpen.ts';

export interface MusicServiceOptions {
  readonly appleDynamics?: GainCache & { clear(): void };
  /** 构建好的来源包目录，启动时逐个加载 */
  readonly sourceDirectories?: readonly string[];
  readonly packages?: SourcePackagesOptions;
  /** 卸载要求重启时：答复前等 `retire` 做完，答复发出后调 `exit` */
  readonly retire?: () => Promise<void>;
  readonly exit?: () => void;
}

const MAX_BODY_BYTES = 16384;
/** 加入与刷新收藏一次最多一百项，每项带一份展示快照 */
const FAVORITES_BODY_BYTES = 512 * 1024;
/** 两份根清单，原文各最长 2 MB，放进 JSON 字符串要转义 */
const ROOT_BODY_BYTES = 8 * 1024 * 1024;
/** `LOCAL_FILES_LIMIT` 个文件，每个按 600 字节估计 */
const LOCAL_FILES_BODY_BYTES = 12 * 1024 * 1024;
/** 曲目缓存的有效期（毫秒）；过期后先答缓存里的，同时在后台重取 */
const TRACK_REFRESH_MS = 24 * 60 * 60 * 1000;

/** 管理路由 `/music/<动作>`，都用 POST，要求页面来源与令牌 */
export const MUSIC_ACTIONS = [
  'status',
  'search',
  'tracks',
  'list',
  'artist-albums',
  'match',
  'match-save',
  'discover',
  'categories',
  'category',
  'personal',
  'resolve',
  'download',
  'download-progress',
  'local-files',
  'failures',
  'audio-mix',
  'favorites-keys',
  'favorites-list',
  'favorites-add',
  'favorites-remove',
  'favorites-refresh',
  'video',
  'video-stream',
  'video-shots',
  'video-format',
  'video-info',
  'facts',
  'about',
  'login-start',
  'login-check',
  'logout',
  'account',
  'account-favorites',
  'account-favorites-saved',
  'list-saved',
  'account-favorite-keys',
  'account-favorite-set',
  'account-playlist-write',
  'report-play',
  'check-in',
  'components',
  'install',
  'module-catalog',
  'uninstall',
  'cache-stats',
  'cache-clear',
] as const;

function respond(response: ServerResponse, status: number, value: MusicReply<unknown>): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}

export async function startMusicService(directory: string, options: MusicServiceOptions = {}) {
  const lifetime = new AbortController();
  const favorites = await startFavoritesStore(directory);
  const savedFavorites = openAccountFavoriteSnapshots(directory);
  /** 曲目缓存，只存能按 ID 重取曲目的平台 */
  const store = openTrackStore(join(directory, 'music-tracks.v1.sqlite'));
  /** 在线列表的存档；登录或平台设置变了时整个清掉，列表的内容与曲目能否播放都可能随账号变 */
  const lists = openListStore(join(directory, 'music-lists.v1.sqlite'));
  /** 推荐、搜索与曲目资料的答复；个人推荐按账号存 */
  const replies = openUpstreamCache(join(directory, 'music-upstream.v1.sqlite'));
  /** 跨平台核对的结论 */
  const matches = openMatchStore(join(directory, 'music-matches.v1.sqlite'));
  /** 删掉这些平台的列表存档、存着的推荐与核对结论。删不掉时不抛出，登录与退出不因此失败 */
  function forgetSaved(platforms: readonly MusicPlatform[]): void {
    for (const saved of [lists, replies, matches])
      try {
        saved.remove(platforms);
      } catch {
        // 留下的列表在第一页签名变了时照样换掉；个人推荐按账号分开存
      }
  }
  const states = join(directory, 'sources');
  const packages: LoadedSource[] = [];
  const hooks: SourceHooks = {
    invalidate: (name) => {
      stream.clear();
      if (name === 'apple') options.appleDynamics?.clear();
      store.expire();
      forgetSaved(MUSIC_PLATFORMS);
      const owned = packages.find((item) => item.name === name);
      if (!owned) return;
      try {
        const platforms = owned.source.platforms().map((item) => item.platform);
        if (platforms.length) void savedFavorites.forget(platforms);
      } catch {
        // 平台列表暂时读取失败时略过，不中断失效清理
      }
    },
    async probe(url, signal, trusted) {
      const upstream = await openUpstream(url, 'bytes=0-1', signal, trusted);
      upstream.destroy();
      return upstream.statusCode ?? 0;
    },
  };
  const installs = await startInstalledSources({
    state: directory,
    states,
    hooks,
    directories: options.sourceDirectories ?? [],
    bundled: options.packages,
    packages,
  });
  const status = (): MusicStatus => {
    const sources = packageSources(packages);
    const ordered = MUSIC_PLATFORMS.flatMap((platform) =>
      sources.filter((item) => item.platform === platform),
    );
    return {
      platforms: ordered.flatMap((item) => (item.unavailable ? [] : [item.platform])),
      sources: ordered,
      ...(options.appleDynamics &&
        ordered.some((s) => s.platform === 'am' && s.capabilities.mixes?.length) && {
          appleLoudness: true,
        }),
      ncm: 'missing',
      unblock: false,
      lx: 'unconfigured',
      lxServer: null,
      lxHosted: false,
      ...packageStatus(packages),
    };
  };
  /** 这个平台登录的账号，按昵称认，没有昵称时是空串；没登录时为 null */
  const accountOf = (platform: MusicPlatform): string | null => {
    const account = packageSources(packages).find((item) => item.platform === platform)?.account;
    return account ? (account.nickname ?? '') : null;
  };
  /** 正在后台重取的曲目，键是 `平台:ID` */
  const refreshing = new Set<string>();
  type Owned = NonNullable<ReturnType<typeof sourceFor>>;

  /** 提供这个平台的包；没有时以 `code` 失败 */
  function ownerOf(platform: MusicPlatform, code: MusicFailureCode = 'unsupported'): Owned {
    const owned = sourceFor(packages, platform);
    if (!owned) throw new MusicError(code);
    return owned;
  }

  function remember(platform: MusicPlatform, items: readonly MusicTrack[]): void {
    store.put(
      platform,
      items.map((track) => [track.ref.id, track] as const),
    );
  }

  async function fetchTracks(
    owned: Owned,
    platform: MusicPlatform,
    ids: readonly string[],
    signal: AbortSignal,
  ) {
    const answered = await owned.tracks({ platform, ids }, signal);
    if (signal.aborted) throw new MusicError('cancelled');
    const found = new Map(answered.map((track) => [track.ref.id, track]));
    const entries = ids.map((id) => [id, found.get(id) ?? null] as const);
    store.put(platform, entries);
    return entries;
  }

  /** 缓存里没有的向包要，过期的先答缓存里的，同时在后台重取；包答没有的也记下 */
  async function cachedTracks(owned: Owned, input: MusicTracksRequest, signal: AbortSignal) {
    if (!owned.capabilities.tracks) return owned.tracks(input, signal);
    const { platform } = input;
    const stored = store.get(platform, input.ids);
    const known = new Map([...stored].map(([id, entry]) => [id, entry.track] as const));
    const due = [...stored]
      .filter(
        ([id, entry]) =>
          Date.now() - entry.fetched >= TRACK_REFRESH_MS && !refreshing.has(`${platform}:${id}`),
      )
      .map(([id]) => id);
    const missing = input.ids.filter((id) => !known.has(id));
    if (missing.length) {
      for (const [id, track] of await fetchTracks(owned, platform, [...missing, ...due], signal))
        known.set(id, track);
    } else if (due.length) {
      const keys = due.map((id) => `${platform}:${id}`);
      keys.forEach((key) => refreshing.add(key));
      void uninstaller
        .run((held) => fetchTracks(owned, platform, due, AbortSignal.any([lifetime.signal, held])))
        .catch(() => {})
        .finally(() => keys.forEach((key) => refreshing.delete(key)));
    }
    return input.ids.flatMap((id) => known.get(id) ?? []);
  }

  async function search(
    input: MusicSearchRequest,
    signal: AbortSignal,
  ): Promise<MusicSearchResult<MusicSearchKind>> {
    const owned = ownerOf(input.platform, 'not-installed');
    return replies.search(input, async () => {
      if (input.kind !== 'track') return owned.search(input, signal);
      const result = await owned.search({ ...input, kind: 'track' }, signal);
      if (signal.aborted) throw new MusicError('cancelled');
      if (owned.capabilities.tracks) remember(input.platform, result.items);
      return result;
    });
  }

  async function tracks(input: MusicTracksRequest, signal: AbortSignal): Promise<MusicTrack[]> {
    const owned = ownerOf(input.platform, 'not-installed');
    return cachedTracks(owned, input, signal);
  }

  /** 获取集合内容详情（歌单、专辑或艺人热门曲目） */
  async function list(input: MusicListRequest, signal: AbortSignal): Promise<MusicListResult> {
    const owned = ownerOf(input.ref.platform);
    const saved = lists.page(input);
    if (saved) return saved;
    const result = await owned.list(input, signal);
    if (signal.aborted) throw new MusicError('cancelled');
    if (owned.capabilities.tracks) remember(input.ref.platform, result.items);
    lists.put(input, result);
    return result;
  }

  async function resolve(
    ref: MusicRef,
    quality: MusicQuality,
    signal: AbortSignal,
    exclude: readonly string[] = [],
  ) {
    const owned = ownerOf(ref.platform, 'not-installed');
    return owned.resolve(ref, quality, signal, exclude);
  }

  // 启动时先清理上次运行的临时文件，再允许音频预取和音画共享下载写入
  const holdDirectory = join(directory, 'music-shared');
  const shared = await createSharedDownloads(holdDirectory, (message) => console.log(message));
  const downloads = await startTrackDownloads(join(directory, 'music-downloads'), (platform) =>
    sourceFor(packages, platform),
  );
  const stream = startMusicStream({
    holdDirectory: shared.prepareDirectory,
    appleDynamics: options.appleDynamics,
    resolve,
    shared,
    offered: ({ platform, id }) => store.get(platform, [id]).get(id)?.track?.qualities ?? [],
    // 与单曲页、信息页读同一份资料，读过的有存档
    loudness: async (ref, signal) => {
      const { analysis } = await reads.about({ ref }, signal);
      return analysis && { integrated: analysis.loudness, truePeak: analysis.truePeak };
    },
    trustedOrigin: (platform) => sourceFor(packages, platform)?.trustedOrigin() ?? null,
    played: (platform, name, playable) => sourceFor(packages, platform)?.played(name, playable),
    files: {
      owns: (platform) => sourceFor(packages, platform)?.opens === true,
      open: async (ref, quality, signal, mix) => {
        const owned = ownerOf(ref.platform);
        return owned.open(ref, quality, signal, mix);
      },
    },
    openVideo: async (ref, signal, tier, purpose) => {
      const owned = ownerOf(ref.platform);
      return owned.openVideo(ref, signal, tier, purpose);
    },
  });

  const uninstaller = startComponentUninstall({
    // 账号收藏、列表与推荐的存档跟曲目缓存一起按平台删
    store: {
      remove(platforms) {
        store.remove(platforms);
        if (platforms.includes('am')) options.appleDynamics?.clear();
        lists.remove(platforms);
        replies.remove(platforms);
        matches.remove(platforms);
        void savedFavorites.forget(platforms);
      },
    },
    favorites,
    caches: [stream],
    packages: {
      states,
      installer: installs.installer,
      platforms: (name) =>
        packageSources(packages)
          .filter((source) => source.module === name)
          .map((source) => source.platform),
      detach(name) {
        const index = packages.findIndex((item) => item.name === name);
        return index < 0 ? null : (packages.splice(index, 1)[0] ?? null);
      },
      forget: (name, sources) =>
        forgetLegacy(
          name,
          { state: directory, lxData: options.packages?.legacyLxData ?? null },
          sources,
        ),
    },
  });

  const reads = createUpstreamReads({ replies, ownerOf, accountOf, hold: uninstaller.run });

  async function run(
    action: (typeof MUSIC_ACTIONS)[number],
    body: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (signal.aborted) throw new MusicError('cancelled');
    switch (action) {
      case 'status':
        empty(body);
        return status();
      case 'search':
        return search(searchRequest(body), signal);
      case 'tracks':
        return tracks(tracksRequest(body), signal);
      case 'list':
        return list(listRequest(body), signal);
      case 'list-saved': {
        const { kind, ref } = savedListRequest(body);
        return lists.saved(kind, ref);
      }
      case 'match':
        return matches.get(matchRequest(body));
      case 'match-save':
        matches.put(matchWriteRequest(body));
        return {};
      case 'artist-albums':
      case 'discover':
      case 'categories':
      case 'category':
      case 'personal':
      case 'facts':
      case 'about':
        return reads[action](body, signal);
      case 'favorites-keys':
        empty(body);
        return favorites.keys();
      case 'favorites-list': {
        const input = favoriteListRequest(body);
        return favorites.list(input.kind, input.cursor);
      }
      case 'favorites-add': {
        const input = favoriteWriteRequest(body);
        // 收藏按 ID 重建，只收声明能重取曲目的平台；已收的照常能刷新与取消
        const favorable = status().sources.filter((source) => source.capabilities.tracks);
        const known = (platform: string) =>
          favorable.some((source) => source.platform === platform);
        if (input.items.some((item) => !known(item.ref.platform)))
          throw new MusicError('unsupported');
        return favorites.add(input.kind, input.items);
      }
      case 'favorites-refresh': {
        const input = favoriteWriteRequest(body);
        return favorites.refresh(input.kind, input.items);
      }
      case 'favorites-remove': {
        const input = favoriteRemoveRequest(body);
        return { removed: await favorites.remove(input.kind, input.refs) };
      }
      case 'resolve': {
        const input = resolveRequest(body);
        return resolve(input.ref, input.quality, signal);
      }
      case 'download': {
        const input = downloadRequest(body);
        return { file: await downloads.run(input, signal) };
      }
      case 'download-progress':
        return { progress: downloads.progress(refRequest(single(body, 'ref'))) };
      case 'local-files': {
        const files = readLocalFiles(single(body, 'files'));
        if (!files) throw new MusicError('invalid-request');
        stream.useLocalFiles(files);
        return {};
      }
      case 'audio-mix': {
        const path = single(body, 'path');
        const address = typeof path === 'string' ? readMixAddress(path) : null;
        if (!address) throw new MusicError('invalid-request');
        return stream.audioMix(address);
      }
      case 'failures': {
        const after = single(body, 'after');
        if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0)
          throw new MusicError('invalid-request');
        return stream.failures(after);
      }
      // 只答视频路由的路径，不向平台请求：页面先用它装载画面，详情另由 `video` 动作取
      case 'video-stream': {
        const { ref, tier } = videoRequest(body);
        const owned = sourceFor(packages, ref.platform);
        const shares = stream.sharesVideo(ref);
        const path = stream.videoPath(ref, shares ? null : tier);
        if (!owned || !path || !(shares || owned.opensVideo)) throw new MusicError('unsupported');
        return { stream: path };
      }
      case 'video': {
        const { ref, tier } = videoRequest(body);
        const owned = sourceFor(packages, ref.platform);
        const shares = stream.sharesVideo(ref);
        const path = stream.videoPath(ref, shares ? null : tier);
        if (!owned || !path) throw new MusicError('unsupported');
        // MV 没有分节与字幕，也不分档
        if (shares)
          return {
            chapters: [],
            chapterAuthor: null,
            subtitles: [],
            subtitlesNeedLogin: false,
            stream: path,
            format: null,
            tiers: [],
          };
        if (!owned.opensVideo) throw new MusicError('unsupported');
        // 取不到分节、字幕、画面参数与各档时答空的，画面照常
        const optional = <T>(read: Promise<T>, fallback: T) =>
          read.catch((error: unknown) => {
            if (signal.aborted) throw error;
            return fallback;
          });
        const [details, format, tiers] = await Promise.all([
          optional(owned.videoDetails(ref, signal), {
            chapters: [],
            chapterAuthor: null,
            subtitles: [],
            subtitlesNeedLogin: false,
          }),
          optional(owned.videoFormat(ref, signal, tier ?? undefined), null),
          optional(owned.videoTiers(ref, signal), []),
        ]);
        return { ...details, stream: path, format, tiers };
      }
      case 'video-format': {
        const ref = refRequest(single(body, 'ref'));
        const owned = sourceFor(packages, ref.platform);
        if (!owned || !stream.videoPath(ref)) throw new MusicError('unsupported');
        return { format: stream.sharesVideo(ref) ? null : await owned.videoFormat(ref, signal) };
      }
      case 'video-shots': {
        const ref = refRequest(single(body, 'ref'));
        const owned = ownerOf(ref.platform);
        return { shots: await owned.videoShots(ref, signal) };
      }
      case 'video-info': {
        const ref = refRequest(single(body, 'ref'));
        const owned = ownerOf(ref.platform);
        return { info: await owned.videoInfo(ref, signal) };
      }
      case 'login-start': {
        const { platform, rest } = platformRequest(body);
        empty(rest);
        const owned = ownerOf(platform);
        return owned.loginStart(signal);
      }
      case 'login-check': {
        const { platform, rest } = platformRequest(body);
        const key = single(rest, 'key');
        if (typeof key !== 'string' || !key.trim() || key.length > 256)
          throw new MusicError('invalid-request');
        const owned = ownerOf(platform);
        const state = await owned.loginCheck(key, signal);
        // 存档按昵称认账号，昵称相同或没取到时两个账号分不开：每次登录都从没有存档开始
        if (state === 'signed-in') {
          await savedFavorites.forget([platform]);
          forgetSaved([platform]);
        }
        return { state };
      }
      case 'logout': {
        const { platform, rest } = platformRequest(body);
        empty(rest);
        const owned = ownerOf(platform);
        await owned.logout(signal);
        await savedFavorites.forget([platform]);
        forgetSaved([platform]);
        return status();
      }
      case 'account': {
        const { platform, locale } = accountRequest(body, false);
        const owned = ownerOf(platform);
        return owned.accountProfile(locale, signal);
      }
      case 'account-favorites': {
        const { platform, input } = accountFavoritesRequest(body);
        const owned = ownerOf(platform);
        const list = await owned.accountFavorites(input, signal);
        const account = accountOf(platform);
        if (account !== null) void savedFavorites.record(platform, account, input, list);
        return list;
      }
      case 'account-favorites-saved': {
        const { platform, kind, library } = accountFavoriteSavedRequest(body);
        const account = accountOf(platform);
        return account === null ? null : savedFavorites.read(platform, account, kind, library);
      }
      case 'account-favorite-keys': {
        const { platform, rest } = platformRequest(body);
        empty(rest);
        const owned = ownerOf(platform);
        return owned.accountFavoriteKeys(signal);
      }
      case 'account-favorite-set': {
        const { platform, input } = accountFavoriteWriteRequest(body);
        const owned = ownerOf(platform);
        await owned.setAccountFavorite(input, signal);
        return {};
      }
      case 'account-playlist-write': {
        const { platform, input } = accountPlaylistWriteRequest(body);
        const written = await ownerOf(platform).writePlaylist(input, signal);
        if (input.op !== 'create')
          try {
            lists.forget('playlist', { platform, id: input.id });
          } catch {
            // 留下的存档在下次核对第一页时换掉，写入已经成功，不因此失败
          }
        return written;
      }
      case 'report-play': {
        const report = readMusicPlayReport(body);
        if (!report) throw new MusicError('invalid-request');
        const owned = ownerOf(report.ref.platform);
        await owned.reportPlay(report, signal);
        return {};
      }
      case 'check-in': {
        const { platform, task, locale } = accountRequest(body, true);
        const owned = ownerOf(platform);
        return owned.checkIn(task, locale, signal);
      }
      // 临时音频按已写入的字节计入占用，条数只算曲目资料
      case 'cache-stats': {
        empty(body);
        const tracks = store.stats();
        const stores = [lists, replies, matches].reduce((sum, item) => sum + item.stats().bytes, 0);
        const saved = stores + (await savedFavorites.bytes());
        const audio = (await shared.staleBytes()) + stream.heldDiskBytes();
        return { count: tracks.count, bytes: tracks.bytes + saved + audio };
      }
      case 'cache-clear':
        empty(body);
        await shared.prepareDirectory();
        store.clear();
        lists.clear();
        replies.clear();
        matches.clear();
        await Promise.all([savedFavorites.forget(MUSIC_PLATFORMS), stream.clearHeld()]);
        return {};
      case 'components':
        empty(body);
        return installs.components();
      case 'install':
        return installs.install(nameRequest(body));
      case 'module-catalog': {
        const { root, nightly } = catalogRequest(body);
        await installs.accept(root, nightly);
        return {};
      }
      case 'uninstall':
        return uninstaller.uninstall(uninstallRequest(body));
    }
  }

  /** 包声明的管理路由；不是 `/music/<名字>` 或没有包声明时为 null */
  function packageAction(url: string | undefined) {
    const named = /^\/music\/([a-z][a-z0-9-]{0,39})$/.exec(url ?? '');
    return named?.[1] ? sourceAction(packages, named[1]) : null;
  }

  return {
    /** 这个地址是后端或某个包的管理路由 */
    accepts: (url: string | undefined) =>
      MUSIC_ACTIONS.some((action) => url === `/music/${action}`) || packageAction(url) !== null,
    async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
      const client = new AbortController();
      const stop = () => client.abort();
      request.once('aborted', stop);
      response.once('close', stop);
      const signal = AbortSignal.any([lifetime.signal, client.signal]);
      try {
        const action = MUSIC_ACTIONS.find((item) => request.url === `/music/${item}`);
        const packaged = action ? null : packageAction(request.url);
        if (packaged) {
          const body = await readBody(request, packaged.maxBodyBytes ?? MAX_BODY_BYTES);
          // 卸载期间到达的请求等卸载做完才执行，这时重新查找声明路由的包，已卸载的包不再被调用
          const data = await uninstaller.run(async (held) => {
            const current = packageAction(request.url);
            if (!current) throw new MusicError('not-installed');
            return guarded(() => current.run(body, AbortSignal.any([signal, held])));
          });
          if (signal.aborted) throw new MusicError('cancelled');
          respond(response, 200, {
            protocol: MUSIC_PROTOCOL,
            success: true,
            data: data === undefined ? status() : data,
          });
          return;
        }
        if (!action) throw new MusicError('invalid-request');
        const limit =
          action === 'favorites-add' || action === 'favorites-refresh'
            ? FAVORITES_BODY_BYTES
            : action === 'module-catalog'
              ? ROOT_BODY_BYTES
              : action === 'local-files'
                ? LOCAL_FILES_BODY_BYTES
                : MAX_BODY_BYTES;
        const body = await readBody(request, limit);
        const data =
          action === 'uninstall'
            ? await run(action, body, signal)
            : await uninstaller.run((held) => run(action, body, AbortSignal.any([signal, held])));
        if (action === 'uninstall' && readMusicUninstallResult(data)?.restart) {
          await options.retire?.();
          // 页面已断开时 close 事件已经发生过，直接关闭
          if (response.destroyed) options.exit?.();
          else response.once('close', () => options.exit?.());
        }
        if (signal.aborted) throw new MusicError('cancelled');
        respond(response, 200, { protocol: MUSIC_PROTOCOL, success: true, data });
      } catch (error) {
        const failure =
          error instanceof MusicError ? error : new MusicError('upstream-unavailable');
        const code = failure.code;
        respond(response, httpStatus(code), {
          protocol: MUSIC_PROTOCOL,
          success: false,
          error: { code, message: failure.message },
        });
      } finally {
        request.off('aborted', stop);
        response.off('close', stop);
      }
    },
    /** 处理宿主请求的音频流转发路由 */
    stream: stream.handle,
    /** 视频页取同轨画面的路由；来源由调用方核对 */
    video: stream.video,
    async dispose(): Promise<void> {
      lifetime.abort();
      store.close();
      lists.close();
      replies.close();
      matches.close();
      stream.dispose();
      await shared.dispose();
      installs.dispose();
      await Promise.allSettled(packages.map(({ source }) => source.dispose()));
      await savedFavorites.flush();
    },
  };
}
