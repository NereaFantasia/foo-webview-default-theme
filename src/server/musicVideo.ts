import {
  isInteger,
  isRecord,
  isText,
  readMusicRef,
  readMusicTrack,
  type MusicRef,
  type MusicTrack,
} from './musicObjects.ts';

// 同轨画面的视频详情：打开视频页时按需取，不随列表下发。画面由后端的视频路由交给页面的 `<video>`

export interface MusicVideoChapter {
  /** 起止秒，在曲目的时间轴上 */
  readonly start: number;
  readonly end: number;
  readonly title: string;
}

export interface MusicVideoCue {
  /** 起止秒 */
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface MusicVideoSubtitle {
  /** 语言标签，如 `zh-CN`、`en` */
  readonly language: string;
  /** 平台给的名字，如「中文（自动生成）」，字幕菜单里原样显示 */
  readonly name: string;
  /** 机器识别生成的字幕 */
  readonly generated: boolean;
  /** 按起点排好 */
  readonly cues: readonly MusicVideoCue[];
}

export interface MusicVideoDetails {
  /** 按起点排好；没有分节时为空 */
  readonly chapters: readonly MusicVideoChapter[];
  /** 分节取自置顶评论时为评论作者的名字；分节来自平台或没有分节时为 null */
  readonly chapterAuthor: string | null;
  /** 没有字幕或要登录才能取时为空 */
  readonly subtitles: readonly MusicVideoSubtitle[];
  /** 来源答复字幕要登录后才能取 */
  readonly subtitlesNeedLogin: boolean;
}

export const MUSIC_VIDEO_DYNAMIC_RANGES = ['sdr', 'pq', 'hlg'] as const;

/** 视频路由交出的那一路画面的参数；来源给不出的项为 null */
export interface MusicVideoFormat {
  /** RFC 6381 的编码串，如 `avc1.640032` */
  readonly codecs: string | null;
  /** 像素 */
  readonly width: number | null;
  readonly height: number | null;
  /** 平均帧率，每秒帧数 */
  readonly frameRate: number | null;
  /** 平均码率，比特每秒 */
  readonly bitrate: number | null;
  /** `pq` 是 HDR10 一类，`hlg` 是 HLG；来源没标明时为 null */
  readonly dynamicRange: (typeof MUSIC_VIDEO_DYNAMIC_RANGES)[number] | null;
  /** 这一路所在的档；来源不分档时为 null */
  readonly tier: Pick<MusicVideoTier, 'id' | 'name'> | null;
}

export const MUSIC_VIDEO_LOCKS = ['login', 'vip', 'codec', 'unavailable'] as const;

/** 画质菜单里的一档 */
export interface MusicVideoTier {
  /** 平台的档位编号，选档时原样交回 */
  readonly id: number;
  /** 平台给的名字，如「1080P 高清」，菜单里原样显示 */
  readonly name: string;
  /** 放不了的原因：要登录、要会员、只有页面解不了的编码，或别的原因；能放时为 null */
  readonly locked: (typeof MUSIC_VIDEO_LOCKS)[number] | null;
}

export interface MusicVideo extends MusicVideoDetails {
  /**
   * 视频路由的路径与查询串，带后端这次启动的令牌，选了档时还带档位；
   * 页面加上 `http://127.0.0.1:<端口>` 交给 `<video>`
   */
  readonly stream: string;
  /** 来源给不出时为 null */
  readonly format: MusicVideoFormat | null;
  /** 画质菜单的各档，从高到低；来源不分档时为空 */
  readonly tiers: readonly MusicVideoTier[];
}

/** 视频文件中可独立解码的画面，时间是容器时间轴上的秒，位置与长度是字节数 */
export interface MusicVideoKeyframe {
  readonly time: number;
  readonly offset: number;
  readonly size: number;
}

/** 与正在播放的同一份文件对应。description 是 avcC 的内容，以 Base64 传输 */
export interface MusicVideoKeyframes {
  readonly codec: string;
  readonly description: string;
  readonly size: number;
  readonly frames: readonly MusicVideoKeyframe[];
}

/** 进度条缩略图：几张拼图按时间顺序排，每张 `columns`×`rows` 格，格子从左到右、从上到下 */
export interface MusicVideoShots {
  /** 拼图地址，https，页面直接加载 */
  readonly sheets: readonly string[];
  readonly columns: number;
  readonly rows: number;
  /** 每格的像素宽高 */
  readonly width: number;
  readonly height: number;
  /** 每格画面所在的秒，按先后排；第 k 格在第 ⌊k ÷ (columns × rows)⌋ 张拼图 */
  readonly times: readonly number[];
}

/** 视频页信息区的内容。标题、作者与封面取曲目本身；来源给不出的项为 null，没有的列表为空 */
export interface MusicVideoInfo {
  /** 曲目第一位署名者的粉丝数 */
  readonly followers: number | null;
  /** 发布时刻，Unix 毫秒；平台只给日期时为 null，日期取曲目的 `releaseDate` */
  readonly publishedAt: number | null;
  /** 平台原样给的简介，可能有多行；里面的时间点用 `findTimestamps` 找 */
  readonly description: string | null;
  readonly plays: number | null;
  readonly likes: number | null;
  /** 投币数，B 站特有 */
  readonly coins: number | null;
  readonly favorites: number | null;
  /** 按平台给的顺序 */
  readonly tags: readonly string[];
  /** 原创为 true、转载为 false；平台不区分时为 null */
  readonly original: boolean | null;
  readonly series: MusicVideoSeries | null;
  /** MV 对应的原曲；不是 MV 或找不到时为 null */
  readonly song: MusicTrack | null;
}

/** 视频所属的合集 */
export interface MusicVideoSeries {
  /** 合集作为列表的引用，经 `list` 读取 */
  readonly ref: MusicRef;
  readonly title: string;
  /** 这个视频是合集的第几集，从 1 起 */
  readonly index: number;
  readonly count: number;
}

export const MUSIC_VIDEO_TAG_LIMIT = 30;
export const MUSIC_VIDEO_TIER_LIMIT = 20;
export const MUSIC_VIDEO_DESCRIPTION_LIMIT = 10_000;

export const MUSIC_VIDEO_CHAPTER_LIMIT = 500;
export const MUSIC_VIDEO_SHEET_LIMIT = 200;
export const MUSIC_VIDEO_SHOT_LIMIT = 20_000;
export const MUSIC_VIDEO_SUBTITLE_LIMIT = 20;
export const MUSIC_VIDEO_CUE_LIMIT = 20_000;

const STREAM =
  /^\/music\/video\/[a-z]{2}\/[A-Za-z0-9_-]{1,64}\.mp4\?k=[0-9a-f]{32}(?:&q=[1-9]\d{0,5})?$/;
const LANGUAGE = /^[A-Za-z0-9-]{1,35}$/;

function isSpan(value: Record<string, unknown>): value is Record<string, unknown> & {
  readonly start: number;
  readonly end: number;
} {
  const { start, end } = value;
  return (
    typeof start === 'number' &&
    typeof end === 'number' &&
    Number.isFinite(end) &&
    start >= 0 &&
    end >= start
  );
}

function readList<T>(value: unknown, limit: number, read: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const items: T[] = [];
  for (const item of value) {
    const found = read(item);
    if (found === null) return null;
    items.push(found);
  }
  return items;
}

function readChapter(value: unknown): MusicVideoChapter | null {
  if (!isRecord(value) || !isSpan(value) || !isText(value.title, 512)) return null;
  return { start: value.start, end: value.end, title: value.title };
}

function readCue(value: unknown): MusicVideoCue | null {
  if (!isRecord(value) || !isSpan(value) || typeof value.text !== 'string') return null;
  if (value.text.length > 2048) return null;
  return { start: value.start, end: value.end, text: value.text };
}

function readSubtitle(value: unknown): MusicVideoSubtitle | null {
  if (
    !isRecord(value) ||
    typeof value.language !== 'string' ||
    !LANGUAGE.test(value.language) ||
    !isText(value.name, 128) ||
    typeof value.generated !== 'boolean'
  )
    return null;
  const cues = readList(value.cues, MUSIC_VIDEO_CUE_LIMIT, readCue);
  return cues && { language: value.language, name: value.name, generated: value.generated, cues };
}

/** 正数，不超过 `limit`；`integer` 时还要是整数 */
function readMeasure(value: unknown, limit: number, integer: boolean): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= limit &&
    (!integer || Number.isInteger(value))
    ? value
    : undefined;
}

/** 格式不对时为 undefined，与「来源没给」的 null 分开 */
export function readMusicVideoFormat(value: unknown): MusicVideoFormat | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const codecs =
    value.codecs === null ? null : isText(value.codecs, 128) ? value.codecs : undefined;
  const width = readMeasure(value.width, 16384, true);
  const height = readMeasure(value.height, 16384, true);
  const frameRate = readMeasure(value.frameRate, 1000, false);
  const bitrate = readMeasure(value.bitrate, 1e10, false);
  const range = MUSIC_VIDEO_DYNAMIC_RANGES.find((item) => item === value.dynamicRange) ?? null;
  // 不分档的来源可以省略 `tier`，与 null 同义
  const tier = (value.tier ?? null) === null ? null : readTierName(value.tier);
  if (
    tier === undefined ||
    codecs === undefined ||
    width === undefined ||
    height === undefined ||
    frameRate === undefined ||
    bitrate === undefined ||
    (range === null && value.dynamicRange !== null)
  )
    return undefined;
  return { codecs, width, height, frameRate, bitrate, dynamicRange: range, tier };
}

function readTierName(value: unknown): Pick<MusicVideoTier, 'id' | 'name'> | undefined {
  return isRecord(value) && isInteger(value.id, 1) && isText(value.name, 64)
    ? { id: value.id, name: value.name }
    : undefined;
}

function readTier(value: unknown): MusicVideoTier | null {
  const named = readTierName(value);
  if (!named || !isRecord(value)) return null;
  const locked = MUSIC_VIDEO_LOCKS.find((item) => item === value.locked) ?? null;
  return locked === null && value.locked !== null ? null : { ...named, locked };
}

/** `video-stream` 动作的答复：视频路由的路径 */
export function readMusicVideoStream(value: unknown): string | null {
  return isRecord(value) && typeof value.stream === 'string' && STREAM.test(value.stream)
    ? value.stream
    : null;
}

export function readMusicVideo(value: unknown): MusicVideo | null {
  const stream = readMusicVideoStream(value);
  if (!isRecord(value) || stream === null) return null;
  const chapters = readList(value.chapters, MUSIC_VIDEO_CHAPTER_LIMIT, readChapter);
  const subtitles = readList(value.subtitles, MUSIC_VIDEO_SUBTITLE_LIMIT, readSubtitle);
  const author = value.chapterAuthor ?? null;
  const format = readMusicVideoFormat(value.format ?? null);
  const tiers = readList(value.tiers ?? [], MUSIC_VIDEO_TIER_LIMIT, readTier);
  if (
    !chapters ||
    !subtitles ||
    !tiers ||
    new Set(tiers.map((tier) => tier.id)).size !== tiers.length ||
    (author !== null && !isText(author, 128)) ||
    format === undefined
  )
    return null;
  // 早于这个字段的来源包不给，按 false
  const subtitlesNeedLogin = value.subtitlesNeedLogin === true;
  return { stream, chapters, chapterAuthor: author, subtitles, subtitlesNeedLogin, format, tiers };
}

function readCount(value: unknown, limit: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= limit
    ? value
    : null;
}

/** 单帧读取不允许越出当前文件，异常的索引不交给解码器 */
export function readMusicVideoKeyframes(value: unknown): MusicVideoKeyframes | null {
  if (!isRecord(value)) return null;
  const { codec, description, size } = value;
  if (
    typeof codec !== 'string' ||
    !/^avc[13]\.[0-9a-f]{6}$/i.test(codec) ||
    typeof description !== 'string' ||
    description.length < 12 ||
    description.length > 65536 ||
    description.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(description) ||
    !isInteger(size, 1)
  )
    return null;
  let lastTime = -1;
  let next = 0;
  const frames = readList(value.frames, MUSIC_VIDEO_SHOT_LIMIT, (item) => {
    if (!isRecord(item)) return null;
    const { time, offset, size: bytes } = item;
    if (
      typeof time !== 'number' ||
      !Number.isFinite(time) ||
      time < 0 ||
      time <= lastTime ||
      !isInteger(offset, next) ||
      !isInteger(bytes, 1) ||
      bytes > 8 * 1024 * 1024 ||
      offset > size - bytes
    )
      return null;
    lastTime = time;
    next = offset + bytes;
    return { time, offset, size: bytes };
  });
  return frames?.length ? { codec, description, size, frames } : null;
}

/** 缩略图的格数要装得下全部时间点；拼图只认 https 地址 */
export function readMusicVideoShots(value: unknown): MusicVideoShots | null {
  if (!isRecord(value) || !Array.isArray(value.sheets) || !Array.isArray(value.times)) return null;
  const columns = readCount(value.columns, 100);
  const rows = readCount(value.rows, 100);
  const width = readCount(value.width, 4096);
  const height = readCount(value.height, 4096);
  const { sheets, times } = value;
  if (!columns || !rows || !width || !height) return null;
  if (!sheets.length || sheets.length > MUSIC_VIDEO_SHEET_LIMIT) return null;
  if (
    !times.length ||
    times.length > Math.min(MUSIC_VIDEO_SHOT_LIMIT, sheets.length * columns * rows)
  )
    return null;
  const urls: string[] = [];
  for (const sheet of sheets) {
    if (typeof sheet !== 'string' || sheet.length > 2048 || !sheet.startsWith('https://'))
      return null;
    urls.push(sheet);
  }
  const seconds: number[] = [];
  for (const time of times) {
    const last = seconds.at(-1) ?? -1;
    if (typeof time !== 'number' || !Number.isFinite(time) || time < last) return null;
    seconds.push(time);
  }
  return { sheets: urls, columns, rows, width, height, times: seconds };
}

function readSeries(value: unknown): MusicVideoSeries | null {
  if (!isRecord(value) || !isText(value.title, 256)) return null;
  const ref = readMusicRef(value.ref);
  const { index, count } = value;
  return ref && isInteger(index, 1) && isInteger(count, index)
    ? { ref, title: value.title, index, count }
    : null;
}

/**
 * 信息区的各项逐项读：某一项形状不对时当作来源没给，其余照用。来源包与页面的版本对不上时（如新加的字段），
 * 只缺那一项，不整份丢掉
 */
export function readMusicVideoInfo(value: unknown): MusicVideoInfo | null {
  if (!isRecord(value)) return null;
  const count = (field: unknown) => (isInteger(field) ? field : null);
  const { publishedAt, description, original } = value;
  return {
    followers: count(value.followers),
    publishedAt: isInteger(publishedAt, 1) ? publishedAt : null,
    description: isText(description, MUSIC_VIDEO_DESCRIPTION_LIMIT) ? description : null,
    plays: count(value.plays),
    likes: count(value.likes),
    coins: count(value.coins),
    favorites: count(value.favorites),
    tags: Array.isArray(value.tags)
      ? value.tags.filter((tag) => isText(tag, 64)).slice(0, MUSIC_VIDEO_TAG_LIMIT)
      : [],
    original: typeof original === 'boolean' ? original : null,
    series: readSeries(value.series),
    song: readMusicTrack(value.song),
  };
}

// 下面三个读后端路由的答复：外面包一层对象，没有时里面是 null

export function readVideoShotsReply(
  data: unknown,
): { readonly shots: MusicVideoShots | null } | null {
  if (typeof data !== 'object' || data === null || !('shots' in data)) return null;
  if (data.shots === null) return { shots: null };
  const shots = readMusicVideoShots(data.shots);
  return shots && { shots };
}

export function readVideoInfoReply(data: unknown): MusicVideoInfo | null {
  return typeof data === 'object' && data !== null && 'info' in data
    ? readMusicVideoInfo(data.info)
    : null;
}

export function readVideoFormatReply(
  data: unknown,
): { readonly format: MusicVideoFormat | null } | null {
  if (typeof data !== 'object' || data === null || !('format' in data)) return null;
  const format = readMusicVideoFormat(data.format);
  return format === undefined ? null : { format };
}

/** 时间点：m:ss、mm:ss、h:mm:ss，冒号可以是全角，可以套在括号里 */
const STAMP =
  /[(（【[]?(?<![\d:：])(?:(\d{1,2})[:：])?(\d{1,3})[:：]([0-5]\d)(?![\d:：])[)）】\]]?/g;

/** 文字里的时间点：秒，与连同括号在文字里的起止下标 */
export function findTimestamps(text: string): { start: number; from: number; to: number }[] {
  return [...text.matchAll(STAMP)].flatMap((match) => {
    const [found, hours, minutes, secs] = match;
    if (hours !== undefined && Number(minutes) > 59) return [];
    const start = Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(secs);
    return [{ start, from: match.index, to: match.index + found.length }];
  });
}
