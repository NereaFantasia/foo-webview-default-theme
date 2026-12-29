import { MediaElementFollower } from 'foo-webview-sdk/bridge';
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { log } from '../diagnostics/eventLog.ts';

/** `switching` 是换了源、新源还没出第一帧，元素显示留下的上一帧 */
export type VideoElementStatus =
  'loading' | 'switching' | 'ready' | 'buffering' | 'unsupported' | 'failed';

/** HTMLMediaElement.HAVE_FUTURE_DATA：接下来一小段已可播 */
const HAVE_FUTURE_DATA = 3;
/** 网络地址的源从交给跟随器到出第一帧超过这么久时记进运行日志，毫秒 */
const SLOW_FRAME_MS = 600;

/**
 * 元素是否卡在等数据。只有该往前走时才算：fb2k 暂停时、跟随器重新读取宿主时钟期间，元素都是暂停的，
 * 那时画面不动是预期的，不是缓冲
 */
export function isStalled(video: Pick<HTMLMediaElement, 'paused' | 'readyState'>): boolean {
  return !video.paused && video.readyState < HAVE_FUTURE_DATA;
}

/** 元素的数据与传输状态一变就重新判一次是否卡住 */
const STALL_EVENTS = ['waiting', 'canplay', 'seeked', 'pause'] as const;

/** 缓冲只发生在已出画面之后：加载中、失败与不支持不因元素的等待而改变，等待结束或元素暂停就回到就绪 */
export function followStalled(status: VideoElementStatus, stalled: boolean): VideoElementStatus {
  if (status === 'ready' && stalled) return 'buffering';
  if (status === 'buffering' && !stalled) return 'ready';
  return status;
}

/** 把元素此刻的画面留作 poster：换了源、新源出第一帧之前元素显示它。没有画面可留时答 false */
function holdFrame(video: HTMLVideoElement): boolean {
  if (video.readyState < video.HAVE_CURRENT_DATA || video.videoWidth === 0) return false;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (!context) return false;
  try {
    context.drawImage(video, 0, 0);
    video.poster = canvas.toDataURL('image/jpeg', 0.9);
    return true;
  } catch {
    // 画面跨源、没有 CORS 头时读不出像素
    return false;
  }
}

interface HeldFollower {
  readonly video: HTMLVideoElement;
  readonly retry: number;
  readonly instance: MediaElementFollower;
}

/**
 * 让静音的 video 元素跟随 fb2k 的播放位置。跟随器与元素同生共死，换曲只换源：
 * 同一文件在章节间切换时 SDK 沿用已加载的资源，只改时间轴起点
 * 页面不在前台（`active` 为 false）或被 Activity 藏起时跟随器挂起，源与缓冲保留，再显示时不重新加载
 *
 * `opened` 是宿主打开曲目的次数。跟随器每收到一次换曲都丢掉源的路径、停在最后一帧，宿主重开同一首（切换音频流、
 * 单曲循环）时路径与起点都不变，要靠这个次数重新交源。`resuming` 为 true 时页面正按住进度、等宿主原位重开，这期间跟随器挂起、不交源
 * `stalled` 为 true 时声音没在走，跟随器挂起，画面停在当前帧。宿主这时仍报播放中，跟随器会按时间往前推算、
 * 再被宿主报来的位置拉回，反复播放同一小段
 * `keepFrame` 为 true 时，换成别的源之前把当前画面留作 poster，新源出第一帧之前状态是 `switching`；
 * 为 false 时丢掉留下的画面。换到没有画面的曲目时应为 false，免得之后的视频先显示更早的画面
 * `renew` 只给网络地址的源：地址失效时向它要新地址
 */
export function useVideoElement(
  ref: RefObject<HTMLVideoElement | null>,
  path: string | null,
  timelineOffset: number,
  {
    opened,
    resuming,
    stalled,
    keepFrame,
    active,
    retry,
    renew,
    onSwitch,
  }: {
    readonly opened: number;
    readonly resuming: boolean;
    readonly stalled: boolean;
    readonly keepFrame: boolean;
    readonly active: boolean;
    readonly retry: number;
    readonly renew?: () => Promise<string>;
    /** 交源只代表地址已交给元素，试播要等寻轨结束、当前帧可用 */
    readonly onSwitch?: (ready: boolean) => void;
  },
): VideoElementStatus {
  const [status, setStatus] = useState<VideoElementStatus>('loading');
  const follower = useRef<HeldFollower | null>(null);
  const shown = useRef<string | null>(null);
  /** 网络地址的源开始装载的时刻，出第一帧时清空 */
  const sourcedAt = useRef<number | null>(null);
  const confirm = useEffectEvent((ready: boolean) => {
    if (!onSwitch || !active || resuming || shown.current !== path) return false;
    onSwitch(ready);
    return true;
  });
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let disposed = false;
    const held = follower.current;
    const reused = held?.video === video && held.retry === retry;
    if (held && !reused) held.instance.dispose();
    const instance = reused ? held.instance : new MediaElementFollower(video);
    follower.current = { video, retry, instance };
    // 宿主原位重开同一首时先报从片头播放，换曲之后才跳回原处。按住进度期间挂起，跟随器不跟着片头对时，
    // 元素停在原处的帧上
    if (active && !resuming && !stalled) instance.resume();
    else instance.suspend();
    const failed = () => {
      if (!disposed && !confirm(false))
        setStatus(video.error?.code === 3 || video.error?.code === 4 ? 'unsupported' : 'failed');
    };
    // 容器能读、画面解不了时（如 MPEG-4 Part 2 配 AAC），元素只剩音轨：装载照常完成，宽度为 0，不报错
    const ready = () => {
      if (disposed || video.seeking || video.readyState < video.HAVE_CURRENT_DATA) return;
      if (video.videoWidth > 0) {
        confirm(true);
        video.removeAttribute('poster');
        setStatus('ready');
        const loading = sourcedAt.current === null ? 0 : performance.now() - sourcedAt.current;
        sourcedAt.current = null;
        if (loading > SLOW_FRAME_MS) log.warn('media', 'frame.slow', { ms: Math.round(loading) });
        return;
      }
      if (confirm(false)) return;
      setStatus('unsupported');
      void instance.setSource(null).catch(() => {});
    };
    // 缓冲与否只看元素此刻的状态，不按事件记旗：暂停期间的等待不算；播放中跳转后等数据算，
    // 很快恢复的由 VideoStage 的 BUFFERING_DELAY_MS 压住不提示
    const waiting = () => {
      if (!disposed) setStatus((value) => followStalled(value, isStalled(video)));
    };
    const off = instance.onError(failed);
    video.addEventListener('loadeddata', ready);
    video.addEventListener('playing', ready);
    video.addEventListener('seeked', ready);
    for (const name of STALL_EVENTS) video.addEventListener(name, waiting);
    return () => {
      disposed = true;
      off();
      video.removeEventListener('loadeddata', ready);
      video.removeEventListener('playing', ready);
      video.removeEventListener('seeked', ready);
      for (const name of STALL_EVENTS) video.removeEventListener(name, waiting);
      // 元素还在文档里是被 Activity 藏起或依赖变了，只挂起；元素离开文档才是卸载
      // ponytail: 视频页在藏起期间被卸下时，React 不再清理副作用，挂起的跟随器留到页面重载。
      // 迷你模式下没有离开视频页的入口；出现这类入口时，改由不会被藏起的 VideoRoot 持有跟随器
      if (video.isConnected) {
        instance.suspend();
        return;
      }
      instance.dispose();
      follower.current = null;
    };
  }, [ref, active, resuming, stalled, retry]);
  useEffect(() => {
    const video = ref.current;
    const instance = follower.current?.instance;
    if (!video || !instance || !active) return;
    let stale = false;
    // 换成别的源之前留下当前画面；同一文件换章节沿用已加载的资源，不用留
    const held = keepFrame && path !== shown.current && holdFrame(video);
    if (!keepFrame) video.removeAttribute('poster');
    shown.current = path;
    const waiting = (value: VideoElementStatus) =>
      held || (keepFrame && value === 'switching') ? 'switching' : 'loading';
    if (!path) {
      setStatus(waiting);
      void instance.setSource(null).catch(() => {});
      return;
    }
    // 换曲时跟随器的时钟归零，按住期间不交源。按住结束时宿主已跳回原处，这时再交源
    if (resuming) return;
    // 换成别的文件时 setSource 当场清掉旧源，元素回到 HAVE_NOTHING，调用之后才看得出要不要回到加载中。
    // 同一文件沿用已加载的资源，不再触发装载事件。跟随器对时跳转期间 readyState 只降到 HAVE_METADATA，不算加载
    const pending = instance.setSource(path, { timelineOffset, ...(renew ? { renew } : {}) });
    if (video.readyState === video.HAVE_NOTHING) {
      setStatus(waiting);
      sourcedAt.current = /^https?:/i.test(path) ? performance.now() : null;
    }
    pending
      .then(() => {
        if (!stale && !video.seeking && video.readyState >= 2 && video.videoWidth > 0) {
          confirm(true);
          setStatus('ready');
        }
      })
      .catch(() => {
        if (!stale && !confirm(false)) setStatus('failed');
      });
    return () => {
      stale = true;
    };
  }, [ref, path, timelineOffset, opened, resuming, active, retry, renew, keepFrame]);
  return status;
}
