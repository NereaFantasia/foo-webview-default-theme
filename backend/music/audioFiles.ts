import type { MusicSourceBytes } from '../../src/server/musicSource.ts';
import type { AudioRequest } from '../../src/server/onlineAddress.ts';
import { readAudioMixReport, type AudioMixReport } from '../../src/server/musicMix.ts';
import { MusicError } from '../../src/server/musicError.ts';
import type { GainFile } from './m4aReplayGain.ts';

export const AUDIO_TYPES = { mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4' } as const;

/** 记住的包交出的文件数，最久没用的先丢。与 B 站包自己留的已打开音频数相同 */
const OPENED_KEPT = 50;
/** 仅提前打开且从未读过的文件，超过三分钟后首次播放重新取址。再次预打开时留出最后 90 秒的播放时间 */
const WARM_FILE_MS = 3 * 60_000;

export function audioFileKey({ ref, quality, mix, loudness }: AudioRequest): string {
  return JSON.stringify([ref.platform, ref.id, quality, mix, !!loudness]);
}

export function createAudioFiles(
  load: (input: AudioRequest, signal: AbortSignal) => Promise<GainFile>,
) {
  interface OpenEntry {
    readonly controller: AbortController;
    readonly promise: Promise<GainFile>;
    report?: AudioMixReport | null;
    preparedAt?: number;
    waiters: number;
    settled: boolean;
  }

  /** 同一份音频的预开、播放和跳读复用同一条记录，失败的不留 */
  const opened = new Map<string, OpenEntry>();
  let warming: { key: string; stop: AbortController } | undefined;

  /**
   * 打开包直接交出的文件；新打开的与取地址共用同时进行的数量上限。
   * 同一首的读信息、解码、拖动与预取通知共用一次打开，不再排在别的曲目的打开后面：
   * 加入一张列表时宿主逐首预先打开，正在放的那首等它们会晚几秒才出声。
   * 还没打开完的请求全部中止时，把取消传给包，免得为已经不用的曲目申请上游许可
   */
  function openFile(input: AudioRequest, signal: AbortSignal, prepare = false): Promise<GainFile> {
    if (signal.aborted) return Promise.reject(new MusicError('cancelled'));
    const { mix } = input;
    const key = audioFileKey(input);
    let entry = opened.get(key);
    if (
      entry?.settled &&
      entry.preparedAt !== undefined &&
      Date.now() - entry.preparedAt >= (prepare ? WARM_FILE_MS / 2 : WARM_FILE_MS)
    )
      entry = undefined;
    if (entry) {
      if (!prepare) entry.preparedAt = undefined;
      opened.delete(key);
      opened.set(key, entry);
    } else {
      const controller = new AbortController();
      const promise = load(input, controller.signal);
      entry = {
        controller,
        promise,
        waiters: 0,
        settled: false,
        preparedAt: prepare ? Date.now() : undefined,
      };
      const current = entry;
      promise.then(
        (file) => {
          current.settled = true;
          if (file.actualMix === 'stereo' || (mix && file.actualMix === mix))
            current.report = readAudioMixReport(file);
        },
        () => {
          current.settled = true;
          forgetFile(key, promise);
        },
      );
      opened.set(key, entry);
      for (const [oldKey, old] of opened) {
        if (opened.size <= OPENED_KEPT) break;
        if (old !== entry && old.settled) opened.delete(oldKey);
      }
    }
    if (entry.settled) return entry.promise;

    const current = entry;
    current.waiters += 1;
    let left = false;
    const onAbort = () => leave();
    const leave = () => {
      if (left) return;
      left = true;
      signal.removeEventListener('abort', onAbort);
      current.waiters -= 1;
      if (current.waiters > 0 || current.settled) return;
      current.controller.abort();
      forgetFile(key, current.promise);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    current.promise.then(leave, leave);
    return current.promise;
  }

  function forgetFile(key: string, opening: Promise<MusicSourceBytes>): void {
    if (opened.get(key)?.promise === opening) opened.delete(key);
  }

  /** 只预先打开下一首。换掉候选时退出等待，已有播放请求共用的打开仍然有效 */
  function warmFile(input: AudioRequest): void {
    const key = audioFileKey(input);
    if (warming?.key === key) return;
    warming?.stop.abort();
    const stop = new AbortController();
    warming = { key, stop };
    void openFile(input, stop.signal, true)
      .catch(() => {})
      .finally(() => {
        if (warming?.stop === stop) warming = undefined;
      });
  }

  return {
    openFile,
    forgetFile,
    warmFile,
    cached(key: string) {
      const entry = opened.get(key);
      return entry?.settled ? entry.promise : undefined;
    },
    /** 只看本次打开的文件，不因查询或预开下一首而报告已经切换 */
    audioMix(input: AudioRequest): AudioMixReport {
      const entry = opened.get(audioFileKey(input));
      return entry?.preparedAt === undefined && entry?.report ? entry.report : { actualMix: null };
    },
    clear() {
      warming?.stop.abort();
      warming = undefined;
      for (const entry of opened.values()) if (!entry.settled) entry.controller.abort();
      opened.clear();
    },
  };
}
