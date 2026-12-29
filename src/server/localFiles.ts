import {
  isRecord,
  isText,
  MUSIC_QUALITIES,
  readMusicRef,
  type MusicQuality,
  type MusicRef,
} from './musicObjects.ts';

/** 一次最多登记的文件数 */
export const LOCAL_FILES_LIMIT = 20_000;

const LOCAL_FILE = /^(?:[a-z]:\\|\\\\[^\\]).*\.(?:flac|mp3|m4a)$/i;

/** 在线曲目下载到本地的文件。音频路由收到同一首的播放请求时可以改读它 */
export interface LocalMusicFile {
  readonly ref: MusicRef;
  /** 绝对路径，扩展名是 `isLocalMusicPath` 认的几种 */
  readonly path: string;
  /** 文件的实际档位 */
  readonly quality: MusicQuality;
  /** 文件里写有曲目增益 */
  readonly gain?: true;
}

/** 本地磁盘或网络共享上的 FLAC、MP3、M4A */
export const isLocalMusicPath = (value: unknown): value is string =>
  isText(value) && LOCAL_FILE.test(value);

/** 有一项不合格就整份不收，答 null */
export function readLocalFiles(value: unknown): readonly LocalMusicFile[] | null {
  if (!Array.isArray(value) || value.length > LOCAL_FILES_LIMIT) return null;
  const files: LocalMusicFile[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { path, gain } = item;
    const ref = readMusicRef(item.ref);
    const quality = MUSIC_QUALITIES.find((known) => known === item.quality);
    if (!ref || !quality || !isLocalMusicPath(path) || (gain !== undefined && gain !== true))
      return null;
    files.push({ ref, path, quality, ...(gain ? { gain } : {}) });
  }
  return files;
}
