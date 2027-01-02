import { MusicError } from '../../src/server/musicError.ts';
import { SPATIAL_MIXES } from '../../src/server/musicMix.ts';
import { FAVORITE_KINDS } from '../../src/server/musicFavorites.ts';
import { isInteger, isRecord, isText } from '../../src/server/musicObjects.ts';
import { MUSIC_SEARCH_KINDS } from '../../src/server/musicProtocol.ts';
import type {
  MusicSource,
  MusicSourceAction,
  MusicSourceCapabilities,
} from '../../src/server/musicSource.ts';
import type { AppleAccount } from './appleAccount.ts';
import { createAppleCatalog, storefrontOf } from './appleCatalog.ts';
import type { AppleHost } from './appleHost.ts';
import { createApplePersonal } from './applePersonal.ts';
import { createApplePlayback } from './applePlayback.ts';
import { APPLE_BRAND, APPLE_PLATFORM, APPLE_QUALITIES, isAppleCatalogId } from './appleRecords.ts';
import { findAppleTransition } from './appleTransition.ts';
import { createAppleVideo } from './appleVideo.ts';

/** 识曲用的 PCM 一秒的字节数 */
const PCM_SECOND = 32_000;
/** 识曲的请求体上限，放得下 12 秒的片段 */
const EXCERPT_BODY_BYTES = 600_000;

const CAPABILITIES: MusicSourceCapabilities = {
  search: MUSIC_SEARCH_KINDS,
  tracks: true,
  lists: ['album', 'playlist', 'artist'],
  artistAlbums: true,
  discover: ['banners', 'charts', 'playlists', 'new-tracks', 'new-albums', 'videos'],
  // 内容照账号的地区编排，不能另选
  discoverAreas: ['all'],
  categories: true,
  personal: ['for-you', 'album-picks', 'artist-new', 'shelves', 'recent', 'radio', 'similar'],
  login: false,
  qualities: APPLE_QUALITIES,
  audioExtension: 'm4a',
  playReports: true,
  download: true,
  favorites: FAVORITE_KINDS,
  favoriteWrites: FAVORITE_KINDS,
  playlists: { nameLimit: 100 },
  library: FAVORITE_KINDS,
};

type Check = (value: unknown) => boolean;
type Fields = Readonly<Record<string, Check>>;

const optional =
  (valid: Check): Check =>
  (value) =>
    value === undefined || valid(value);
const matches =
  (pattern: RegExp): Check =>
  (value) =>
    typeof value === 'string' && pattern.test(value);

const isName = matches(/^[a-z][a-z-]{0,39}$/);
/** 艺人、歌曲、专辑等是数字，歌单以 `pl.` 或 `p.` 开头，电台以 `ra.` 开头 */
const isId = matches(/^[A-Za-z0-9][\w.-]{0,99}$/);
const isArtistIds: Check = (value) =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 8 &&
  value.every(matches(/^\d{1,20}$/));

const PLACE: Fields = {
  storefront: matches(/^[a-z]{2}$/),
  // 省略时用这个地区的默认语言
  language: optional(matches(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/)),
};
/** 3 到 12 秒的 16 kHz、单声道、16 位小端 PCM，base64 */
const isExcerpt: Check = (value) =>
  typeof value === 'string' &&
  value.length >= (3 * PCM_SECOND * 4) / 3 &&
  value.length <= (12 * PCM_SECOND * 4) / 3 &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(value);
const OBJECT: Fields = { ...PLACE, kind: isName, id: isId };

/**
 * 各操作的请求体，路由是 `apple-` 加操作名。能用的种类与版块见 `wasm/items.go` 的 `kinds`，
 * 各操作的说明与答复的形状见 `wasm/catalog.go`
 */
const OPERATIONS: Readonly<Record<string, Fields>> = {
  search: {
    ...PLACE,
    kind: isName,
    term: (value) => isText(value, 200),
    // 上一页答复里的 `nextOffset`；第一页省略
    offset: optional(isInteger),
  },
  details: OBJECT,
  shelf: { ...OBJECT, shelf: isName, offset: optional(isInteger) },
  charts: {
    ...PLACE,
    genre: optional(matches(/^\d{1,10}$/)),
    cursor: optional(matches(/^[\w=&%-]{1,200}$/)),
  },
  genres: PLACE,
  candidates: {
    ...OBJECT,
    id: optional(isId),
    code: optional(matches(/^[A-Za-z0-9]{8,14}$/)),
    query: optional((value) => isText(value, 200)),
  },
  'artist-albums': { ...PLACE, ids: isArtistIds },
  recognize: { pcm: isExcerpt },
};

const isLoginUsername = (value: unknown) =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= 256 &&
  !/[\r\n\0]/.test(value);
const isLoginPassword = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\r\n\0]/.test(value);
const isLoginId = matches(/^[A-Za-z0-9._@-]{1,128}$/);
const isTwoFactorCode = (value: unknown) =>
  typeof value === 'string' && /^\d{6}$/.test(value.replace(/[\s-]/g, ''));
const isSlotGuid = matches(/^[A-Za-z0-9._-]{4,128}$/);

function checked(body: unknown, fields: Fields): Record<string, unknown> {
  if (
    !isRecord(body) ||
    Object.keys(body).some((key) => !Object.hasOwn(fields, key)) ||
    Object.entries(fields).some(([key, valid]) => !valid(body[key]))
  )
    throw new MusicError('invalid-request');
  return body;
}

const LANGUAGE: Fields = { language: PLACE.language };
/** 媒体库对象的 ID 以 `l.`、`i.`、`p.`、`r.` 开头 */
const OWNED: Fields = { ...LANGUAGE, kind: isName, id: isId };

/** 要登录的操作，由 `appleAccount.ts` 带上用户令牌。说明与答复的形状见 `wasm/personal.go` */
const PRIVATE_OPERATIONS: Readonly<Record<string, Fields>> = {
  lyrics: { ...LANGUAGE, id: matches(/^\d{1,20}$/) },
  library: {
    ...LANGUAGE,
    kind: isName,
    sort: optional(matches(/^-?[a-zA-Z]{1,20}$/)),
    favorites: optional((value) => typeof value === 'boolean'),
    offset: optional(isInteger),
  },
  'library-details': OWNED,
  'library-shelf': { ...OWNED, offset: optional(isInteger) },
  'library-search': {
    ...LANGUAGE,
    kind: isName,
    term: (value) => isText(value, 200),
    offset: optional(isInteger),
  },
  'library-state': {
    kind: isName,
    ids: (value) => Array.isArray(value) && value.length <= 100 && value.every(isId),
  },
  'library-set': { kind: isName, id: isId, on: (value) => typeof value === 'boolean' },
  personal: { ...LANGUAGE, kind: isName, offset: optional(isInteger) },
  recommendations: {
    ...LANGUAGE,
    timezone: matches(/^[+-]\d{2}:\d{2}$/),
    id: optional(isId),
  },
  replay: LANGUAGE,
};

export interface AppleSourceOptions {
  readonly stateDirectory?: string;
  readonly audioMix?: true;
}

/** 提供专有操作与通用的搜索、目录列表、发现、个人推荐、只读云端收藏和音频流；登录仍由 Apple 自己的卡片负责 */
export function startAppleSource(
  host: AppleHost,
  account: AppleAccount,
  options: AppleSourceOptions = {},
): MusicSource {
  const unsupported = () => Promise.reject(new MusicError('unsupported'));
  const capabilities = options.audioMix ? { ...CAPABILITIES, mixes: SPATIAL_MIXES } : CAPABILITIES;
  const catalog = createAppleCatalog(host, account);
  const personal = createApplePersonal(account);
  const playback = createApplePlayback({
    host,
    account,
    stateDirectory: options.stateDirectory,
  });
  const video = createAppleVideo({
    host,
    account,
    stateDirectory: options.stateDirectory,
  });
  return {
    platforms() {
      return [
        {
          platform: APPLE_PLATFORM,
          capabilities,
          account: account.sourceAccount(),
          brand: APPLE_BRAND,
        },
      ];
    },
    search: catalog.search,
    tracks: catalog.tracks,
    list: catalog.list,
    artistAlbums: catalog.artistAlbums,
    discover: catalog.discover,
    categories: catalog.categories,
    category: catalog.category,
    facts: catalog.facts,
    about: catalog.about,
    personal: personal.personal,
    async open(ref, quality, signal, mix, purpose) {
      const file = await playback.open(ref, quality, signal, mix, purpose);
      return { ...file, loudness: (stop) => catalog.loudness(ref, stop) };
    },
    openVideo: video.openVideo,
    videoDetails: video.videoDetails,
    videoFormat: video.videoFormat,
    videoTiers: video.videoTiers,
    videoInfo: video.videoInfo,
    account: {
      profile: unsupported,
      checkIn: unsupported,
      favorites: personal.favorites,
      favoriteKeys: personal.favoriteKeys,
      setFavorite: personal.setFavorite,
      writePlaylist: personal.writePlaylist,
      async reportPlay({ ref, startedAt, listenedMs, durationMs, origin }, signal) {
        if (!isAppleCatalogId(ref.id)) throw new MusicError('invalid-request');
        const play = { id: ref.id, startedAt, listenedMs, durationMs };
        await account.call(
          'report-play',
          origin ? { ...play, [origin.kind]: origin.id } : play,
          signal,
        );
      },
    },
    actions: {
      ...Object.fromEntries(
        Object.entries(OPERATIONS).map(([operation, fields]): [string, MusicSourceAction] => [
          `apple-${operation}`,
          {
            ...(operation === 'recognize' ? { maxBodyBytes: EXCERPT_BODY_BYTES } : {}),
            run: async (body, signal) => host.call(operation, checked(body, fields), signal),
          },
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(PRIVATE_OPERATIONS).map(
          ([operation, fields]): [string, MusicSourceAction] => [
            `apple-${operation}`,
            {
              run: async (body, signal) => account.call(operation, checked(body, fields), signal),
            },
          ],
        ),
      ),
      // 智能过渡用：答这一首的节拍分析。不是 Apple 的曲目按曲名、艺人与时长找同一首
      'apple-transition': {
        run: async (body, signal) => {
          const { id, title, artist, durationMs } = checked(body, {
            id: optional(matches(/^\d{1,20}$/)),
            title: (value) => isText(value, 200),
            artist: (value) => typeof value === 'string' && value.length <= 200,
            durationMs: isInteger,
          });
          const song = {
            ...(typeof id === 'string' ? { id } : {}),
            title: String(title),
            artist: String(artist),
            durationMs: Number(durationMs),
          };
          return findAppleTransition(host, await storefrontOf(account, signal), song, signal);
        },
      },
      'apple-account': {
        run: async (body, signal) => {
          const { refresh } = checked(body, { refresh: optional((value) => value === true) });
          return account.account(refresh === true, signal);
        },
      },
      'apple-login-start': {
        run: async (body, signal) => {
          const { username, password } = checked(body, {
            username: isLoginUsername,
            password: isLoginPassword,
          });
          const result = await account.loginStart(
            String(username).trim(),
            String(password),
            signal,
          );
          if (result.status === 'signed-in') {
            playback.clear();
            video.clear();
            catalog.clear();
          }
          return result;
        },
      },
      'apple-login-2fa': {
        run: async (body, signal) => {
          const { loginId, code } = checked(body, {
            loginId: isLoginId,
            code: isTwoFactorCode,
          });
          const normalizedCode = String(code).replace(/[\s-]/g, '');
          const result = await account.login2FA(String(loginId), normalizedCode, signal);
          if (result.status === 'signed-in') {
            playback.clear();
            video.clear();
            catalog.clear();
          }
          return result;
        },
      },
      'apple-login-cancel': {
        run: async (body, signal) => {
          const { loginId } = checked(body, { loginId: isLoginId });
          return account.loginCancel(String(loginId), signal);
        },
      },
      'apple-logout': {
        run: async (body) => {
          checked(body, {});
          const state = await account.logout();
          playback.clear();
          video.clear();
          catalog.clear();
          return state;
        },
      },
      'apple-slots': {
        run: async (body, signal) => {
          checked(body, {});
          return account.deviceSlots(signal);
        },
      },
      'apple-slot-remove': {
        run: async (body, signal) => {
          const { guid } = checked(body, { guid: isSlotGuid });
          return account.removeDeviceSlot(String(guid), signal);
        },
      },
    },
    resolve: unsupported,
    async dispose() {
      try {
        await host.dispose();
      } finally {
        catalog.clear();
        await Promise.all([playback.dispose(), video.dispose()]);
      }
    },
  };
}
