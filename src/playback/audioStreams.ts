import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { waitForHost, type HostReadyFace } from '../host/waitForHost.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { PlaybackService, PlaybackState } from './playbackContract.ts';

/**
 * 多音频流文件（MKV、MP4、MKA 等）的流列表与选择。选择是 foobar2000 按文件记的偏好，与自带的流选择共用；
 * 改的是正在播放的文件时，宿主在原位置重启这首曲目，新流立即生效
 *
 * 只缓存正在用到的文件：`retain` 第一次用到时查询，最后一处不再用到时丢掉。选择变化靠事件回读，不轮询：
 * 主题自己写入时有 `audio:audioStreamChanged`；别的写入者（如自带界面）改了偏好时只有该文件的 `metadb:changed`
 */

type StreamsAnswer = Awaited<ReturnType<typeof fb.audio.getAudioStreams>>;
export type AudioStream = Extract<StreamsAnswer, { success: true }>['streams'][number];

export interface AudioStreamEntry {
  /** 按序号排列；输入不提供流信息或查询失败时为空 */
  readonly streams: readonly AudioStream[];
  /** 生效的那一路的序号 */
  readonly selected: number | null;
}

export type AudioStreamNotice = 'unsupported' | 'failed';

export type AudioStreamsHost = HostReadyFace & Pick<typeof fb, 'audio' | 'on'>;

/** 正在播放的曲目与进度，以及让进度停在原位的暂留；切换正在播的文件时用 */
export interface AudioStreamsPlayback {
  readonly state: Atom<Pick<PlaybackState, 'track' | 'position'>>;
  readonly holdPosition: PlaybackService['holdPosition'];
}

export interface AudioStreamsService {
  /** 键为去掉章节后缀的文件路径（`fileOf`） */
  readonly entries: Atom<ReadonlyMap<string, AudioStreamEntry>>;
  /** 切换失败的提示，由轻提示显示 */
  readonly notice: Atom<AudioStreamNotice | null>;
  /** 开始用到这个文件，返回不再用到时调用的函数 */
  retain(file: string): () => void;
  select(file: string, stream: AudioStream): Promise<void>;
  clearNotice(): void;
  dispose(): void;
}

const SUBSONG_SUFFIX = /\|subsong:\d+$/;

/** 偏好按文件记，同一文件的各章节共用一份 */
export function fileOf(handle: string): string {
  return handle.replace(SUBSONG_SUFFIX, '');
}

export function startAudioStreams(
  store: Store,
  host: AudioStreamsHost = fb,
  playback?: AudioStreamsPlayback,
): AudioStreamsService {
  const entries = atom<ReadonlyMap<string, AudioStreamEntry>>(new Map());
  const notice = atom<AudioStreamNotice | null>(null);
  const users = new Map<string, number>();
  // 每个文件最近一次请求的序号：查询、回读与切换的晚到应答都不覆盖更新的请求
  const latest = new Map<string, number>();
  let serial = 0;
  let disposed = false;
  const offs: (() => void)[] = [];
  const waiter = waitForHost(host);

  function put(file: string, entry: AudioStreamEntry | null): void {
    const current = store.get(entries);
    if (!entry && !current.has(file)) return;
    const next = new Map(current);
    if (entry) next.set(file, entry);
    else next.delete(file);
    store.set(entries, next);
  }

  function patch(file: string, selected: number | null): void {
    const entry = store.get(entries).get(file);
    if (entry && entry.selected !== selected) put(file, { ...entry, selected });
  }

  /** 登记一次请求，返回的函数判断应答到达时它是否仍是这个文件最新的请求 */
  function claim(file: string): () => boolean {
    const mine = ++serial;
    latest.set(file, mine);
    return () => !disposed && users.has(file) && latest.get(file) === mine;
  }

  async function load(file: string): Promise<void> {
    const current = claim(file);
    if (!(await waiter.done)) return;
    const answer = await settle(() => host.audio.getAudioStreams(file));
    if (!current()) return;
    const streams = answer?.success ? answer.streams : [];
    put(file, { streams, selected: streams.find((stream) => stream.selected)?.index ?? null });
  }

  async function reread(file: string): Promise<void> {
    if ((store.get(entries).get(file)?.streams.length ?? 0) < 2) return;
    const current = claim(file);
    const answer = await settle(() => host.audio.getAudioStreamSelection(file));
    if (current() && answer?.success) patch(file, answer.selectedIndex);
  }

  void (async () => {
    if (!(await waiter.done) || disposed) return;
    offs.push(
      host.on('audio:audioStreamChanged', ({ path, selectedIndex }) =>
        patch(fileOf(path), selectedIndex),
      ),
      host.on('metadb:changed', (event) => {
        // 播放次数一类组件只请求刷新显示，文件没有变
        if (event.fromHook) return;
        for (const file of store.get(entries).keys()) {
          if (event.truncated || event.handles.some((handle) => fileOf(handle) === file))
            void reread(file);
        }
      }),
    );
  })();

  return {
    entries,
    notice,
    retain(file) {
      const count = users.get(file) ?? 0;
      users.set(file, count + 1);
      if (count === 0) void load(file);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (users.get(file) ?? 1) - 1;
        if (left > 0) {
          users.set(file, left);
          return;
        }
        users.delete(file);
        latest.delete(file);
        put(file, null);
      };
    },
    async select(file, stream) {
      const entry = store.get(entries).get(file);
      if (!entry || entry.selected === stream.index) return;
      const current = claim(file);
      // 改的是正在播的文件时宿主在原位重开这一首：进度先归零再跳回，期间按住原位，宿主答已重开时等它跳回再交还
      const playing = playback && store.get(playback.state);
      const track = playing?.track;
      const release =
        playback && playing && track && fileOf(track.handle || track.path) === file
          ? playback.holdPosition(playing.position)
          : null;
      // 选回默认流时清除偏好，而不是把默认流的序号记成偏好
      const answer = await settle(() =>
        stream.default
          ? host.audio.setAudioStream(file)
          : host.audio.setAudioStream(file, stream.index),
      );
      release?.(answer?.success === true && answer.restarted);
      if (disposed) return;
      if (answer?.success) {
        if (current()) patch(file, answer.selectedIndex);
        return;
      }
      const unsupported = answer?.code === 'NOT_SUPPORTED';
      store.set(notice, unsupported ? 'unsupported' : 'failed');
      // 文件已不能选流（如被替换成单流的同名文件）：重新查询，入口随结果隐藏
      if (unsupported && users.has(file)) void load(file);
    },
    clearNotice() {
      if (!disposed) store.set(notice, null);
    },
    dispose() {
      disposed = true;
      waiter.cancel();
      for (const off of offs.splice(0)) off();
    },
  };
}

export const audioStreamsKey = serviceKey<AudioStreamsService>('audioStreams');
