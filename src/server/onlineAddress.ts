import {
  isMvTrack,
  MUSIC_PLATFORMS,
  MUSIC_QUALITIES,
  type MusicQuality,
  type MusicRef,
} from './musicObjects.ts';
import { SPATIAL_MIXES, supportsMix, type AudioMix, type SpatialMix } from './musicMix.ts';
import type { MusicSourceCapabilities } from './musicSource.ts';

/** 平台在能力里声明的音频扩展名 */
export type OnlineAudioExtension = NonNullable<MusicSourceCapabilities['audioExtension']>;

/** 档位与混音参与音频文件复用，不改变曲目身份 */
export interface AudioRequest {
  readonly ref: MusicRef;
  readonly quality: MusicQuality;
  /** 没有此参数时使用立体声音质 */
  readonly mix?: SpatialMix;
  /** 加入队列时是否为这首歌提供 ReplayGain 信息 */
  readonly loudness?: boolean;
}

/** 播放器打开占位地址时才取真实音频。后端重启后只替换端口，保留原请求 */
export interface OnlineAddress extends AudioRequest {
  readonly port: number;
  /** 地址用的是平台声明的扩展名时才有；改写端口或档位时要沿用 */
  readonly extension?: OnlineAudioExtension;
}

// 与后端音频路由收的路径同一规则；ID 不在这个字符集里的曲目没有占位地址
const PATH = /^\/music\/stream\/([a-z]{2})\/([A-Za-z0-9_-]{1,64})\.(mp3|flac|m4a)$/;
const HOST = '127.0.0.1';

// 同一条目的身份、封面和标题都会解析地址。只记完整地址的校验结果，端口或档位变了自然重新解析
const PARSED_LIMIT = 4096;
const PARSED = new Map<string, OnlineAddress>();

/**
 * MV 用 m4a；平台声明了扩展名时用它；否则按请求的档位取 mp3 或 flac。实际格式由 fb2k 按内容识别。
 * ID 不能放进地址时答 null
 */
export function onlineAddress(
  port: number,
  ref: MusicRef,
  quality: MusicQuality,
  declared?: OnlineAudioExtension,
  mix: AudioMix = 'stereo',
  loudness = false,
): string | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(ref.id)) return null;
  const extension = isMvTrack(ref)
    ? 'm4a'
    : (declared ?? (quality === 'flac' || quality === 'flac24bit' ? 'flac' : 'mp3'));
  const apple = extension === 'm4a' && supportsMix(ref);
  const extra = apple && mix !== 'stereo' ? `&mix=${mix}` : '';
  const gain = apple && loudness ? '&rg=1' : '';
  return `http://${HOST}:${port}/music/stream/${ref.platform}/${ref.id}.${extension}?q=${quality}${extra}${gain}`;
}

/**
 * 打不开的在线曲目由音频路由改答这么长的静音，秒。fb2k 收到错误会弹窗，收到静音则照常放完、接着放下一首。
 * 不到 0.5 秒时 fb2k 会漏报换曲，超过 1.1 秒会计入收听次数
 */
export const SILENT_SECONDS = 0.7;

/** 宿主给在线曲目报出的时长不到 1 秒时，正在放的是代替它的静音 */
export const isSilentOpen = (duration: number): boolean => duration > 0 && duration < 1;

/** 音频路由用这个响应头把起播前核对的失败码交给页面 */
export const CHECK_FAILURE_HEADER = 'X-Music-Failure';

/** 页面和后端共用地址规则。只有后端收取预读通知、起播前的核对和 MV 接续请求 */
export function readStreamRoute(url: URL, method?: string) {
  const match = PATH.exec(url.pathname);
  const platform = MUSIC_PLATFORMS.find((item) => item === match?.[1]);
  const id = match?.[2];
  const extension = match?.[3] === 'flac' || match?.[3] === 'm4a' ? match[3] : 'mp3';
  const query = url.searchParams;
  const quality = MUSIC_QUALITIES.find((item) => item === query.get('q'));
  if (!platform || !id || !quality || url.hash || url.username || url.password) return null;
  const ref = { platform, id };
  const requested = query.get('mix');
  const mix = SPATIAL_MIXES.find((value) => value === requested);
  const loudness = query.has('rg');
  if ((requested !== null || loudness) && (extension !== 'm4a' || !supportsMix(ref))) return null;
  if ((requested !== null && !mix) || (loudness && query.get('rg') !== '1')) return null;
  const mode = method === 'HEAD' ? query.get('hold') : null;
  const resume = method === 'GET' ? query.get('resume') : null;
  const notice = mode === '1' || mode === 'open' || mode === 'check';
  if (query.size !== 1 + Number(!!mix) + Number(loudness) + Number(notice || resume !== null))
    return null;
  return { ref, quality, extension, mix, loudness, mode, resume } as const;
}

/** 不是占位地址（本地文件、电台、别的网址）时答 null */
export function readOnlineAddress(path: string): OnlineAddress | null {
  if (!path.startsWith(`http://${HOST}:`)) return null;
  const known = PARSED.get(path);
  if (known) return known;
  let url: URL;
  try {
    url = new URL(path);
  } catch {
    return null;
  }
  const route = readStreamRoute(url);
  const port = Number(url.port);
  if (!route || url.hostname !== HOST || !Number.isInteger(port) || port <= 0) return null;
  const address: OnlineAddress = {
    port,
    ref: route.ref,
    quality: route.quality,
    ...(route.mix ? { mix: route.mix } : {}),
    ...(route.loudness && { loudness: true }),
    ...(route.extension === 'm4a' ? { extension: route.extension } : {}),
  };
  if (PARSED.size >= PARSED_LIMIT) {
    const oldest = PARSED.keys().next().value;
    if (oldest !== undefined) PARSED.delete(oldest);
  }
  PARSED.set(path, address);
  return address;
}

/** 旧队列里按音质生成的 mp3、flac 地址仍能播放，只有歌曲的 m4a 地址可以切混音和查询版本 */
export function readMixAddress(path: string): OnlineAddress | null {
  const address = readOnlineAddress(path);
  return address?.extension === 'm4a' && supportsMix(address.ref) ? address : null;
}
