import { stableProfileFromPixels, type CoverProfile } from '../../theme/coverPalette.ts';

/**
 * 发送给 Worker 的 JPEG 或 PNG 解码任务
 *
 * - `width`、`height`：缩放后的尺寸。只提供 `width` 时高度按比例计算，都省略时按原尺寸解码
 * - `sample`：取色时缩放到的正方形边长（像素），省略时不取色
 */
export interface ImageJob {
  readonly id: number;
  readonly blob: Blob;
  readonly width?: number;
  readonly height?: number;
  readonly sample?: number;
}

function isJob(value: unknown): value is ImageJob {
  if (typeof value !== 'object' || value === null) return false;
  const job: Partial<Record<keyof ImageJob, unknown>> = value;
  return (
    typeof job.id === 'number' &&
    job.blob instanceof Blob &&
    (job.width === undefined || typeof job.width === 'number') &&
    (job.height === undefined || typeof job.height === 'number') &&
    (job.sample === undefined || typeof job.sample === 'number')
  );
}

function optionsOf(job: ImageJob): ImageBitmapOptions {
  if (job.width === undefined) return {};
  return job.height === undefined
    ? { resizeWidth: job.width, resizeQuality: 'high' }
    : { resizeWidth: job.width, resizeHeight: job.height, resizeQuality: 'high' };
}

/** 将图片缩放到边长 `size` 的正方形后取色，无法读取像素时为 null */
function profileOf(bitmap: ImageBitmap, size: number): CoverProfile | null {
  try {
    const context = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, size, size);
    return stableProfileFromPixels(context.getImageData(0, 0, size, size).data);
  } catch {
    return null;
  }
}

// 带缩放的 createImageBitmap 在调用线程上执行缩放。数百万像素的扫描件在页面主线程上每张需要三十多毫秒，因此移到 Worker 中。
// 无法解码时返回 null
addEventListener('message', (event: MessageEvent<unknown>) => {
  const job = event.data;
  if (!isJob(job)) throw new Error('解图参数无效');
  void createImageBitmap(job.blob, optionsOf(job))
    .catch(() => null)
    .then((bitmap) => {
      const profile = bitmap && job.sample ? profileOf(bitmap, job.sample) : null;
      postMessage({ id: job.id, bitmap, profile }, { transfer: bitmap ? [bitmap] : [] });
    });
});
