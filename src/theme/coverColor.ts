import { fetchImage } from '../host/fetchImage.ts';
import { isCoverProfile, type CoverProfile, type CoverSeed } from './coverPalette.ts';
export { seedFromPixels, type CoverSeed } from './coverPalette.ts';

export const SAMPLE_SIZE = 64;

/**
 * 读取图片并缩放到边长 `size` 的正方形，返回其像素。通过 fetch 读取，因为 fb2k 协议的 img 绘制到 canvas 后，安全策略禁止读取像素。
 * 响应状态不是 2xx 或无法创建上下文时返回 null，网络或解码失败时 reject
 */
export async function samplePixels(
  url: string,
  size = SAMPLE_SIZE,
  signal?: AbortSignal,
): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
  const response = await fetchImage(url, signal);
  if (!response.ok) return null;
  const bitmap = await createImageBitmap(await response.blob());
  try {
    signal?.throwIfAborted();
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    // 缺省的缩放质量会隔着像素取点，细节密集的封面取到的颜色因此不稳定
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, size, size);
    return context.getImageData(0, 0, size, size).data;
  } finally {
    bitmap.close();
  }
}

/** 读取图片的强调色，响应失败或没有可靠的强调色时为 null */
export async function seedFromUrl(url: string): Promise<CoverSeed | null> {
  const pixels = await samplePixels(url);
  if (!pixels) return null;
  const accent = (await analyzeCoverPixels(pixels)).accent;
  return accent ? { hue: accent.hue, chroma: accent.chroma } : null;
}

/**
 * 在 Worker 中分析封面颜色，完成、取消或失败后立即释放 Worker，10 秒内未完成时 reject。
 * `pixels` 的缓冲会转移给 Worker，需要保留像素时应先复制
 */
export function analyzeCoverPixels(
  pixels: Uint8ClampedArray<ArrayBuffer>,
  signal?: AbortSignal,
): Promise<CoverProfile> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./coverColorWorker.ts', import.meta.url), {
      type: 'module',
    });
    const finish = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(signal?.reason ?? new Error('封面取色已取消'));
    };
    const timeout = setTimeout(() => {
      finish();
      reject(new Error('封面取色超时'));
    }, 10_000);
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<unknown>) => {
      finish();
      const value = event.data;
      if (isCoverProfile(value)) resolve(value);
      else reject(new Error('封面取色结果无效'));
    };
    worker.onerror = () => {
      finish();
      reject(new Error('封面取色失败'));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('封面取色结果无法读取'));
    };
    try {
      worker.postMessage(pixels, [pixels.buffer]);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
