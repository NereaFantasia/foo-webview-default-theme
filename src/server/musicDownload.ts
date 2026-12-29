import { isInteger, isRecord, MUSIC_QUALITIES, type MusicQuality } from './musicObjects.ts';

const EXTENSIONS = ['flac', 'mp3', 'm4a'] as const;

/** 后端写好的临时文件，由页面写标签后移走 */
export interface MusicDownload {
  readonly path: string;
  /** 按文件内容认出的格式 */
  readonly extension: (typeof EXTENSIONS)[number];
  readonly bytes: number;
  /** 上游报告的音质；未知时为 null */
  readonly quality: MusicQuality | null;
}

/** 平台给的音质不高于请求里的 `above`，没有下载 */
export const NOT_BETTER = 'not-better';

export interface MusicDownloadProgress {
  readonly received: number;
  /** 整个文件的字节数；上游没报时为 null */
  readonly size: number | null;
}

/** `/music/download` 的答复：`file` 为 null 表示本机写不进临时目录 */
export function readMusicDownload(
  data: unknown,
): { readonly file: MusicDownload | typeof NOT_BETTER | null } | null {
  if (!isRecord(data)) return null;
  const { file } = data;
  if (file === null || file === NOT_BETTER) return { file };
  if (!isRecord(file)) return null;
  const { path, bytes } = file;
  const extension = EXTENSIONS.find((item) => item === file.extension);
  const quality =
    file.quality === null ? null : MUSIC_QUALITIES.find((item) => item === file.quality);
  if (typeof path !== 'string' || !path || !extension || !isInteger(bytes, 1)) return null;
  return quality === undefined ? null : { file: { path, extension, bytes, quality } };
}

/** `/music/download-progress` 的答复：`progress` 为 null 表示没有在下载这一首 */
export function readMusicDownloadProgress(
  data: unknown,
): { readonly progress: MusicDownloadProgress | null } | null {
  if (!isRecord(data)) return null;
  const { progress } = data;
  if (progress === null) return { progress };
  if (!isRecord(progress)) return null;
  const { received, size } = progress;
  return isInteger(received) && (size === null || isInteger(size))
    ? { progress: { received, size } }
    : null;
}
