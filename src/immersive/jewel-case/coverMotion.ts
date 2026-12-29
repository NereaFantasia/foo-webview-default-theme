/** 时长不超过此值（毫秒）的帧按 100 ms 播放，与浏览器播放 GIF 的行为一致 */
const MIN_DELAY_MS = 10;
const DEFAULT_DELAY_MS = 100;

/** 封面上要播放的动态画面：整个动图文件，或无声短片 */
export interface CaseMotion {
  /** 曲目身份（`trackKeyOf`），只贴在这一首的盒子上 */
  readonly key: string;
  readonly url: string;
  readonly video: boolean;
  /** 停在当前画面，只对短片有效 */
  readonly paused: boolean;
}

/** 逐帧画出动态封面的 canvas，舞台把它做成贴图 */
export interface CoverMotion {
  readonly canvas: HTMLCanvasElement;
  /** 每帧调用一次。画面更新时返回 true，调用方应更新贴图 */
  tick(now: number): boolean;
  /** 画面还会不会变；没有这一项的一直会变 */
  running?(): boolean;
  setPaused?(paused: boolean): void;
  dispose(): void;
}

/**
 * 逐帧播放封面动图。按各帧的时长解码，绘制到边长 `size` 的 canvas 上，播放完毕后从头循环。
 * `url` 是整个动图文件的地址（GIF、WebP、APNG）。浏览器不支持 ImageDecoder 或无法解码时，不输出任何帧
 */
export function createCoverMotion(url: string, size: number): CoverMotion {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  let decoder: ImageDecoder | null = null;
  let frames = 0;
  let next = 0;
  // 下一帧的显示时刻（`performance.now()` 的毫秒数）
  let due = 0;
  let decoding = false;
  let fresh = false;
  let closed = false;

  void (async () => {
    const blob = await (await fetch(url)).blob();
    if (closed || typeof ImageDecoder === 'undefined') return;
    const own = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
    if (closed) {
      own.close();
      return;
    }
    decoder = own;
    // 全部数据已一次性提供，解析完成后帧数才完整
    await own.completed;
    frames = own.tracks.selectedTrack?.frameCount ?? 0;
  })().catch(() => undefined);

  function decode(index: number, now: number) {
    if (!decoder) return;
    decoding = true;
    decoder.decode({ frameIndex: index }).then(
      ({ image }) => {
        decoding = false;
        if (!closed && context) {
          context.drawImage(image, 0, 0, size, size);
          fresh = true;
        }
        // VideoFrame 的时长单位为微秒
        const delay = (image.duration ?? 0) / 1000;
        due = now + (delay > MIN_DELAY_MS ? delay : DEFAULT_DELAY_MS);
        image.close();
      },
      () => {
        decoding = false;
      },
    );
  }

  return {
    canvas,
    /** 每帧调用一次。画面更新时返回 true，调用方应更新贴图 */
    tick(now) {
      if (fresh) {
        fresh = false;
        return true;
      }
      if (frames === 0 || decoding || now < due) return false;
      decode(next, now);
      next = (next + 1) % frames;
      return false;
    },
    dispose() {
      closed = true;
      decoder?.close();
      decoder = null;
    },
  };
}

/**
 * 把无声短片循环画到边长 `size` 的 canvas 上
 * 按 CORS 取短片，跨域画面画进来后 canvas 仍能做贴图
 */
export function createCoverVideo(url: string, size: number): CoverMotion {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.loop = true;
  video.preload = 'auto';
  video.src = url;
  let paused = false;
  // 已画到 canvas 上的播放时刻（秒），-1 表示还没画过
  let drawn = -1;
  const play = () => void video.play().catch(() => undefined);
  play();

  return {
    canvas,
    tick() {
      if (!context || video.readyState < video.HAVE_CURRENT_DATA) return false;
      if (video.currentTime === drawn) return false;
      drawn = video.currentTime;
      context.drawImage(video, 0, 0, size, size);
      return true;
    },
    // 暂停时画出一帧就不用再画
    running: () => !video.error && (!paused || drawn < 0),
    setPaused(next) {
      if (next === paused) return;
      paused = next;
      if (paused) video.pause();
      else play();
    },
    dispose() {
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
  };
}
