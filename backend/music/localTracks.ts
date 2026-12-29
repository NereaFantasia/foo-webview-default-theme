// 已下载到本地的在线曲目：音质不低于平台给的时，音频路由改读本地文件
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { LocalMusicFile } from '../../src/server/localFiles.ts';
import { MusicError } from '../../src/server/musicError.ts';
import {
  MUSIC_QUALITIES,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import type { MusicSourceBytes } from '../../src/server/musicSource.ts';
import type { AudioRequest } from '../../src/server/onlineAddress.ts';
import { AUDIO_TYPES, audioFileKey } from './audioFiles.ts';

/** 选定的结果在最后一次请求后保留这么久，毫秒。暂停后再跳转时，读的仍是同一份音频 */
const KEEP_MS = 30 * 60_000;

const EXTENSIONS = ['flac', 'mp3', 'm4a'] as const;

export const qualityRank = (quality: MusicQuality) => MUSIC_QUALITIES.indexOf(quality);

export interface LocalAudio extends MusicSourceBytes {
  readonly type: string;
}

interface Choice {
  readonly file: LocalMusicFile;
  /** 选定本地文件时是它的字节数，用平台的音频时为 0 */
  readonly size: Promise<number>;
  at: number;
}

export interface LocalPickOptions {
  /** 平台现在给的音频是否好于 `quality`；打不开时抛出 */
  readonly beats: (quality: MusicQuality) => Promise<boolean>;
  /** 不沿用已选定的结果。只在这一首即将从头播放时为真 */
  readonly fresh?: boolean;
  /** 从中间读，接的是同一个地址先前选定的那份音频 */
  readonly resumed?: boolean;
}

/** 文件不在、读不到或为空时答 0 */
const sizeOf = (path: string) =>
  stat(path).then(
    (found) => (found.isFile() ? found.size : 0),
    () => 0,
  );

const keyOf = (ref: MusicRef) => `${ref.platform}:${ref.id}`;

const same = (a: LocalMusicFile | undefined, b: LocalMusicFile) =>
  a?.path === b.path && a.quality === b.quality && a.gain === b.gain;

/** `offered` 答曲目在平台上有哪几档，不知道时答空数组 */
export function createLocalTracks(offered: (ref: MusicRef) => readonly MusicQuality[]) {
  let files = new Map<string, LocalMusicFile>();
  const choices = new Map<string, Choice>();

  async function decide(
    { ref, quality, loudness }: AudioRequest,
    file: LocalMusicFile,
    beats: LocalPickOptions['beats'],
  ): Promise<number> {
    const size = await sizeOf(file.path);
    if (!size) return 0;
    // 请求带增益而文件没写增益时，响度与其他曲目不一致，只在平台打不开时才用
    const level = !loudness || file.gain === true;
    const best = Math.max(...offered(ref).map(qualityRank));
    const wanted = Math.min(qualityRank(quality), best < 0 ? Infinity : best);
    if (level && qualityRank(file.quality) >= wanted) return size;
    try {
      return !(await beats(file.quality)) && level ? size : 0;
    } catch {
      return size;
    }
  }

  return {
    /** 换成新的清单。同一首有几个文件时留音质最高的 */
    replace(list: readonly LocalMusicFile[]): void {
      const next = new Map<string, LocalMusicFile>();
      for (const file of list) {
        const key = keyOf(file.ref);
        const kept = next.get(key);
        if (kept && qualityRank(kept.quality) >= qualityRank(file.quality)) continue;
        // 没变的一项沿用原来的对象，`pick` 据此沿用已选的结果
        const old = files.get(key);
        next.set(key, old && same(old, file) ? old : file);
      }
      files = next;
    },
    /** 有没有这一首的本地文件。下载的是立体声，要求空间混音的请求答 false */
    has: ({ ref, mix }: AudioRequest): boolean => !mix && files.has(keyOf(ref)),
    /**
     * 这次请求要读的本地文件；应当用平台的音频时答 null。播放器跳转时按字节位置续读，
     * 所以同一个地址选定后保持不变，直到清单里的这一项改变、`fresh` 为真或超过 `KEEP_MS` 没有请求。
     * 选定的文件中途被移除或换成别的内容（字节数变了）时，续读的请求抛 `MusicError`：字节位置已不同，不能接上
     */
    async pick(
      request: AudioRequest,
      { beats, fresh = false, resumed = false }: LocalPickOptions,
    ): Promise<LocalAudio | null> {
      const file = files.get(keyOf(request.ref));
      if (!file || request.mix) return null;
      const key = audioFileKey(request);
      const now = Date.now();
      for (const [old, { at }] of choices) if (now - at >= KEEP_MS) choices.delete(old);
      let choice = choices.get(key);
      if (!choice || fresh || choice.file !== file) {
        choice = { file, size: decide(request, file, beats), at: now };
        choices.set(key, choice);
      }
      choice.at = now;
      const chosen = await choice.size;
      if (!chosen) return null;
      const { path } = file;
      const size = await sizeOf(path);
      if (resumed && size !== chosen) throw new MusicError('unplayable');
      const extension = EXTENSIONS.find((item) => path.toLowerCase().endsWith(`.${item}`));
      if (size && extension) {
        if (size !== chosen) choices.set(key, { file, size: Promise.resolve(size), at: now });
        return {
          size,
          type: AUDIO_TYPES[extension],
          read: (start, end, signal) => createReadStream(path, { start, end, signal }),
        };
      }
      choices.set(key, { file, size: Promise.resolve(0), at: now });
      return null;
    },
  };
}
