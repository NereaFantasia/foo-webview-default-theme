import type { Track } from 'foo-webview-sdk';
import type { MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { MUSIC_TRACKS_LIMIT } from '../server/musicProtocol.ts';
import {
  isMvTrack,
  type MusicQuality,
  type MusicRef,
  type MusicTrack,
} from '../server/musicObjects.ts';
import type { MusicClient } from './musicClient.ts';
import { isSilentOpen, onlineAddress, readOnlineAddress } from '../server/onlineAddress.ts';
import type { SpatialMix } from '../server/musicMix.ts';
import type { MusicVideoFormat } from '../server/musicVideo.ts';

/** 记住的条数上限，超出时先丢最早记下的；队列一次最多带 2000 首在线曲目 */
const MAX_ENTRIES = 5000;

/** H.273 的传输特性编号 */
const TRANSFERS = { sdr: 1, pq: 16, hlg: 18 } as const;

/**
 * 在线视频的画面参数写成容器视频轨的样子，本地与在线的视频轨按同一套显示与逐帧。
 * `codec` 取编码串开头的四字符码，如 `avc1.640032` 的 `avc1`
 */
export function onlineVideoTrack(format: MusicVideoFormat): MediaContainerTrack {
  const { codecs, width, height, frameRate, bitrate, dynamicRange } = format;
  return {
    id: 'online',
    type: 'video',
    codec: codecs?.split('.')[0] ?? '',
    ...(codecs ? { codecs } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(frameRate ? { frameRate } : {}),
    ...(bitrate ? { bitrate } : {}),
    ...(dynamicRange ? { colorTransfer: TRANSFERS[dynamicRange] } : {}),
  };
}

/** 身份只看平台与 ID，与端口、档位无关 */
export function onlineKey(ref: MusicRef): string {
  return `${ref.platform}:${ref.id}`;
}

type OnlineFields = 'path' | 'title' | 'artist' | 'artists' | 'album' | 'duration';

/** 值为 null 表示后端答没有这一首：上游已下架，或 LX 的记录已淘汰 */
const infoAtom = atom<ReadonlyMap<string, MusicTrack | null>>(new Map());

/** 按 `onlineKey` 查已取到的展示信息；还没取过的不在里面 */
export const onlineTracksAtom: Atom<ReadonlyMap<string, MusicTrack | null>> = atom((get) =>
  get(infoAtom),
);

/** 占位地址里的曲目引用；不是在线曲目时为 null */
export function onlineRefOf(path: string): MusicRef | null {
  return readOnlineAddress(path)?.ref ?? null;
}

/** 这个地址上的在线曲目的 `onlineKey`，不是在线曲目时为 null */
export function onlineKeyAt(path: string): string | null {
  const ref = onlineRefOf(path);
  return ref && onlineKey(ref);
}

/** 同平台的相邻歌曲沿用原端口、音质与混音，MV 仍由自己的音轨决定 */
export function onlinePathBeside(path: string, ref: MusicRef): string | null {
  const address = readOnlineAddress(path);
  return (
    address &&
    onlineAddress(
      address.port,
      ref,
      address.quality,
      address.extension,
      address.mix,
      address.loudness,
    )
  );
}

/** 占位地址对应的展示信息；不是在线曲目、还没取到或后端答没有时为 null */
export function onlineInfoOf(
  path: string,
  tracks: ReadonlyMap<string, MusicTrack | null>,
): MusicTrack | null {
  const address = readOnlineAddress(path);
  return (address && tracks.get(onlineKey(address.ref))) ?? null;
}

/** 封面最小的一档边长，设备像素；往上每档翻倍 */
const COVER_STEP_PX = 128;
const QQ_SIDES = [150, 300, 500, 800] as const;
const KUGOU_MAX_SIDE = 1000;
const APPLE_MAX_SIDE = 1024;

/**
 * 在线封面按设备像素要图；`px` 是显示框较短一边要的长度，不给时取原图。边长向上取到 128、256、512……里的
 * 一档：显示尺寸相近的几处（如结果页与队列的行）要的是同一个地址，换个地方显示直接用浏览器缓存里的那份。
 * - 网易云的图床收 `param=宽y高`；B 站的图床在路径后收 `@高h.webp`，按比例缩、宽高比不变，视频画面是横图，
 *   短边就是高。两家都答跨源许可。B 站图床拒收外站的 Referer；页面只对同源请求带 Referer，所以也能直接加载
 * - QQ 的专辑图与歌手图只有 150、300、500、800 几档，别的边长答 404：取不小于 `px` 的最小一档，最大 800
 * - 酷狗的图按路径里的边长现缩，比原图大时放大，所以最大取来源包原来要的 1000
 * - Apple 的图床按路径末段 `宽x高` 加裁切方式现缩，短边最大取 1024。宽高比与裁切方式不变：视频画面是横图，
 *   歌单封面靠裁切方式取正方形、印上标题
 *
 * 其他地址原样交回
 */
export function onlineCoverUrl(url: string, px?: number): string {
  try {
    const address = new URL(url);
    const side =
      px && px > 0 ? COVER_STEP_PX * 2 ** Math.max(0, Math.ceil(Math.log2(px / COVER_STEP_PX))) : 0;
    if (side && address.hostname.endsWith('.music.126.net'))
      address.searchParams.set('param', `${side}y${side}`);
    if (side && address.hostname.endsWith('.hdslb.com') && !address.pathname.includes('@'))
      address.pathname = `${address.pathname}@${side}h.webp`;
    if (px && px > 0 && address.hostname === 'y.gtimg.cn') {
      const edge = QQ_SIDES.find((candidate) => candidate >= px) ?? 800;
      address.pathname = address.pathname.replace(/\/(T00[12])R\d+x\d+M/, `/$1R${edge}x${edge}M`);
    }
    if (side && address.hostname.endsWith('.kugou.com'))
      address.pathname = address.pathname.replace(
        /^\/(stdmusic|uploadpic\/softhead)\/\d+\//,
        `/$1/${Math.min(side, KUGOU_MAX_SIDE)}/`,
      );
    if (side && address.hostname.endsWith('.mzstatic.com'))
      address.pathname = address.pathname.replace(
        /\/(\d{1,5})x(\d{1,5})([a-z]{2}(?:\.[a-z0-9]+)?\.jpg)$/i,
        (_, width: string, height: string, tail: string) => {
          const scale = Math.min(side, APPLE_MAX_SIDE) / Math.min(Number(width), Number(height));
          return `/${Math.round(Number(width) * scale)}x${Math.round(Number(height) * scale)}${tail}`;
        },
      );
    return address.href;
  } catch {
    return url;
  }
}

/**
 * 以一首歌开的电台的封面，由歌曲封面的地址得出。Apple Music 的电台封面是同一张图换一种裁切方式，外框由图床画上；
 * 其他平台没有这种封面，答 null
 */
export function stationCoverUrl(cover: string | null): string | null {
  const match = /^(https:\/\/[^/]+\.mzstatic\.com\/.+\/\d+x\d+)bb\.jpg$/.exec(cover ?? '');
  return match ? `${match[1]}AM.RSSB04.jpg` : null;
}

/**
 * 把在线曲目的展示信息盖在宿主报的标签上：fb2k 对占位地址只报地址或流里自带的标签。时长以宿主读到的为准，
 * 它还没读到、或正在放代替它的静音时用上游给的。上游不给专辑艺人，流里标签的专辑艺人一并清空，用到它的地方退回曲目艺人。
 * 不是在线曲目或还没有展示信息时原样交回
 */
export function withOnlineTrack<
  T extends Pick<Track, OnlineFields> & Partial<Pick<Track, 'albumArtist' | 'albumArtists'>>,
>(tagged: T, tracks: ReadonlyMap<string, MusicTrack | null>): T {
  const info = onlineInfoOf(tagged.path, tracks);
  if (!info) return tagged;
  const artists = info.artists.map((artist) => artist.name);
  return {
    ...tagged,
    title: info.title,
    artist: artists.join(', '),
    artists,
    album: info.album?.title ?? '',
    duration:
      (tagged.duration > 0 && !isSilentOpen(tagged.duration)) || info.durationMs === null
        ? tagged.duration
        : info.durationMs / 1000,
    ...('albumArtist' in tagged ? { albumArtist: '', albumArtists: [] } : {}),
  };
}

export interface OnlineTracksService {
  /**
   * 补取这些曲目里还没取过的展示信息；已取过或正在取的不重复取。取不到时下次再要会重取。
   * 同一个任务里的几次调用合成一批请求，这批展示信息到了只更新一次
   */
  want(refs: readonly MusicRef[]): void;
  /**
   * 手上已有展示信息的曲目（搜索结果之类）直接记下，起播后不必再向后端要。
   * 搜到的 MV 不带清晰度，记下就放不出画面，所以不记，留给 `want` 取完整的一份
   */
  remember(items: readonly MusicTrack[]): void;
  dispose(): void;
}

/**
 * `port` 是本地后端连上的端口。页面载入时后端往往还没连上，那时的请求当即失败；连上或换端口后，
 * 把取不到的几首再取一次，不必等页面重新挂上再来要
 */
export function startOnlineTracks(
  store: Store,
  client: Pick<MusicClient, 'tracks'>,
  port?: Atom<number | null>,
): OnlineTracksService {
  store.set(infoAtom, new Map());
  const lifetime = new AbortController();
  const pending = new Set<string>();
  const missed = new Map<string, MusicRef>();
  /** 还没发出请求的曲目 ID，按平台 */
  const queued = new Map<MusicRef['platform'], string[]>();
  let flushing: ReturnType<typeof setTimeout> | undefined;

  /** 新记下的排到最后，超出上限时从最早的丢起 */
  function record(entries: Iterable<readonly [string, MusicTrack | null]>) {
    const next = new Map(store.get(infoAtom));
    for (const [key, value] of entries) {
      missed.delete(key);
      next.delete(key);
      next.set(key, value);
    }
    for (const key of next.keys()) {
      if (next.size <= MAX_ENTRIES) break;
      next.delete(key);
    }
    store.set(infoAtom, next);
  }

  async function fetchBatch(platform: MusicRef['platform'], ids: readonly string[]) {
    try {
      const items = await client.tracks({ platform, ids }, { signal: lifetime.signal });
      const found = new Map(items.map((item) => [onlineKey(item.ref), item]));
      if (!lifetime.signal.aborted)
        record(
          ids.map((id) => {
            const key = onlineKey({ platform, id });
            return [key, found.get(key) ?? null] as const;
          }),
        );
    } catch {
      // 后端暂不可用之类的失败：不记为没有结果，后端连上或下次再请求时重取
      if (!lifetime.signal.aborted)
        for (const id of ids) missed.set(onlineKey({ platform, id }), { platform, id });
    } finally {
      for (const id of ids) pending.delete(onlineKey({ platform, id }));
    }
  }

  const stop = port
    ? store.sub(port, () => {
        if (store.get(port) === null || missed.size === 0) return;
        const refs = [...missed.values()];
        missed.clear();
        service.want(refs);
      })
    : undefined;

  function flush() {
    flushing = undefined;
    for (const [platform, ids] of queued)
      for (let start = 0; start < ids.length; start += MUSIC_TRACKS_LIMIT)
        void fetchBatch(platform, ids.slice(start, start + MUSIC_TRACKS_LIMIT));
    queued.clear();
  }

  const service: OnlineTracksService = {
    want(refs) {
      if (lifetime.signal.aborted) return;
      const known = store.get(infoAtom);
      for (const ref of refs) {
        const key = onlineKey(ref);
        if (known.has(key) || pending.has(key)) continue;
        pending.add(key);
        const ids = queued.get(ref.platform);
        if (ids) ids.push(ref.id);
        else queued.set(ref.platform, [ref.id]);
      }
      if (queued.size > 0) flushing ??= setTimeout(flush, 0);
    },
    remember(items) {
      if (!lifetime.signal.aborted)
        record(
          items
            .filter((item) => item.video || !isMvTrack(item.ref))
            .map((item) => [onlineKey(item.ref), item] as const),
        );
    },
    dispose() {
      lifetime.abort();
      clearTimeout(flushing);
      stop?.();
    },
  };
  return service;
}

export const onlineTracksKey = serviceKey<OnlineTracksService>('onlineTracks');

/** 取展示信息时最多等多久，毫秒。后端没连上时不让调用方一直等 */
const INFO_WAIT_MS = 10_000;

/** 在线曲目的展示信息，还没取过时先取，等它到或等到上限。不是在线曲目或没有取到时为 null */
export function loadOnlineInfo(
  store: Store,
  tracks: Pick<OnlineTracksService, 'want'>,
  path: string,
): Promise<MusicTrack | null> {
  const ref = onlineRefOf(path);
  if (!ref) return Promise.resolve(null);
  const key = onlineKey(ref);
  const known = store.get(onlineTracksAtom);
  if (known.has(key)) return Promise.resolve(known.get(key) ?? null);
  tracks.want([ref]);
  return new Promise((resolve) => {
    const done = () => {
      off();
      clearTimeout(timer);
      resolve(store.get(onlineTracksAtom).get(key) ?? null);
    };
    const off = store.sub(onlineTracksAtom, () => {
      if (store.get(onlineTracksAtom).has(key)) done();
    });
    const timer = setTimeout(done, INFO_WAIT_MS);
  });
}

/** 信息页「来源」一节：在线曲目是哪个平台的哪一首、按哪一档加进来的，取到的是不是第三方补全 */
export interface OnlineSource {
  readonly ref: MusicRef;
  readonly quality: MusicQuality;
  readonly mix?: SpatialMix;
  readonly unblocked: boolean;
}

/** 不是在线曲目时为 null；`unblocked` 是 `onlineUnblockedAtom` 的值 */
export function onlineSourceOf(path: string, unblocked: ReadonlySet<string>): OnlineSource | null {
  const address = readOnlineAddress(path);
  return address
    ? {
        ref: address.ref,
        quality: address.quality,
        ...(address.mix ? { mix: address.mix } : {}),
        unblocked: unblocked.has(onlineKey(address.ref)),
      }
    : null;
}
