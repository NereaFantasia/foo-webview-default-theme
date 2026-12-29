// 根据文件扩展名启发式识别视频封装格式；仅作候选判断，实际是否存在有效视频轨取决于解码器

/** 常见视频封装格式扩展名集合；asf、3gp 常用于纯音频，未予收录 */
const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  'mp4',
  'm4v',
  'mov',
  'mkv',
  'webm',
  'avi',
  'wmv',
  'flv',
  'f4v',
  'mpg',
  'mpeg',
  'ts',
  'm2ts',
  'mts',
  'vob',
  'ogv',
  'rm',
  'rmvb',
  'divx',
]);

const SUBSONG_SUFFIX = /\|subsong:\d+$/;
const EXTENSION = /\.([a-z0-9]+)$/i;

/** 提取文件路径中规范化的小写视频扩展名；非视频封装或无扩展名时返回 null，兼容 |subsong:N 后缀 */
export function videoExtensionOf(path: string): string | null {
  const extension = EXTENSION.exec(path.replace(SUBSONG_SUFFIX, ''))?.[1]?.toLowerCase();
  return extension !== undefined && VIDEO_EXTENSIONS.has(extension) ? extension : null;
}

export function isVideoPath(path: string): boolean {
  return videoExtensionOf(path) !== null;
}

/** 容器里的编码 ID（MP4 的样本入口、Matroska 的 CodecID）换成常见的名字 */
const VIDEO_CODECS: Readonly<Record<string, string>> = {
  avc1: 'H.264',
  avc3: 'H.264',
  'V_MPEG4/ISO/AVC': 'H.264',
  hvc1: 'H.265',
  hev1: 'H.265',
  'V_MPEGH/ISO/HEVC': 'H.265',
  vp08: 'VP8',
  V_VP8: 'VP8',
  vp09: 'VP9',
  V_VP9: 'VP9',
  av01: 'AV1',
  V_AV1: 'AV1',
};

/** 视频轨编码的显示名；认不出的编码 ID 照原样 */
export function videoCodecName(codec: string): string {
  return VIDEO_CODECS[codec] ?? codec;
}

/** 音轨与字幕轨的编码 ID 换成常见的名字 */
const STREAM_CODECS: Readonly<Record<string, string>> = {
  mp4a: 'AAC',
  A_AAC: 'AAC',
  Opus: 'Opus',
  A_OPUS: 'Opus',
  fLaC: 'FLAC',
  A_FLAC: 'FLAC',
  'ac-3': 'AC-3',
  A_AC3: 'AC-3',
  'ec-3': 'E-AC-3',
  A_EAC3: 'E-AC-3',
  A_DTS: 'DTS',
  A_TRUEHD: 'TrueHD',
  A_VORBIS: 'Vorbis',
  'A_MPEG/L3': 'MP3',
  'S_TEXT/UTF8': 'SRT',
  'S_TEXT/ASS': 'ASS',
  'S_TEXT/SSA': 'SSA',
  'S_TEXT/WEBVTT': 'WebVTT',
  wvtt: 'WebVTT',
  tx3g: 'TX3G',
  'S_HDMV/PGS': 'PGS',
  S_VOBSUB: 'VobSub',
};

/** 容器里任一条轨的编码显示名；认不出的编码 ID 照原样 */
export function trackCodecName(codec: string): string {
  return VIDEO_CODECS[codec] ?? STREAM_CODECS[codec] ?? codec;
}
