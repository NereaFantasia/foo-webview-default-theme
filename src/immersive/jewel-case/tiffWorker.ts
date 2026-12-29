import { jpegStrips, readTiff, tiffPixels } from './tiff.ts';

/** 发送给 Worker 的 TIFF 解码任务。`buffer` 是整个文件，以转移方式传入。图片宽度超过 `width` 像素时缩小到该宽度 */
export interface TiffJob {
  readonly buffer: ArrayBuffer;
  readonly width: number;
}

function isJob(value: unknown): value is TiffJob {
  if (typeof value !== 'object' || value === null) return false;
  const job: Partial<Record<keyof TiffJob, unknown>> = value;
  return job.buffer instanceof ArrayBuffer && typeof job.width === 'number';
}

async function decode(job: TiffJob): Promise<ImageBitmap | null> {
  const bytes = new Uint8Array(job.buffer);
  const image = readTiff(bytes);
  if (!image) return null;
  const options: ImageBitmapOptions =
    image.width > job.width ? { resizeWidth: job.width, resizeQuality: 'high' } : {};
  if (image.compression !== 7) {
    const pixels = await tiffPixels(image, bytes);
    return pixels && createImageBitmap(new ImageData(pixels, image.width, image.height), options);
  }
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  let top = 0;
  for (const strip of jpegStrips(image, bytes)) {
    const piece = await createImageBitmap(new Blob([strip], { type: 'image/jpeg' }));
    context.drawImage(piece, 0, top);
    piece.close();
    top += image.rowsPerStrip;
  }
  return createImageBitmap(canvas, options);
}

// 扫描件的中位尺寸为 860 万像素，在页面主线程上解码与拼接条带会使滚动卡顿。无法解码时返回 null
addEventListener('message', (event: MessageEvent<unknown>) => {
  const job = event.data;
  if (!isJob(job)) throw new Error('TIFF 参数无效');
  void decode(job)
    .catch(() => null)
    .then((bitmap) => postMessage(bitmap, { transfer: bitmap ? [bitmap] : [] }));
});
