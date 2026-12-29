import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import { isCoverProfile, type CoverProfile } from '../../theme/coverPalette.ts';
import { collectPages, type BookletPage } from './booklet.ts';
import {
  backCandidates,
  DISC_PROBE,
  DISC_RING,
  discCandidates,
  discOfDir,
  hubRingScore,
  imageSize,
  isBackShape,
  isDiscImage,
  isScanDir,
  isScanImage,
  type ImageSize,
} from './scanArt.ts';
import { tiffDirectoryOf, tiffSize } from './tiff.ts';
import type { ImageJob } from './imageWorker.ts';
import type { TiffJob } from './tiffWorker.ts';

/** 读取尺寸所需的文件头字节数。JPEG 的帧头位于 Exif 与内嵌缩略图之后，实测的扫描件中最靠后的约在 95 KB 处 */
const HEAD_BYTES = 128 * 1024;
/** TIFF 的目录不在文件头中时另行读取的字节数，可容纳数百个字段 */
const DIRECTORY_BYTES = 4096;
/** 令牌地址单次响应的字节数上限。文件更大且请求不带 Range 时返回 416，因此大图需要分段读取 */
const SEGMENT_BYTES = 2 * 1024 * 1024;
/** 图片列表与识别结果缓存的专辑目录数上限，达到上限时全部清除 */
const FOLDER_LIMIT = 64;

export type ScanKind = 'back' | 'disc';

interface Picked {
  readonly path: string;
  readonly width: number;
}

/** 曲目目录 → 附近的图片文件 */
const listings = new Map<string, readonly string[]>();
/** 种类与曲目目录 → 识别出的图片，没有时为 null */
const picks = new Map<string, Picked | null>();
/** 曲目目录 → 歌词本各页，没有时为空表 */
const booklets = new Map<string, readonly BookletPage[]>();

function remember<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.size >= FOLDER_LIMIT) cache.clear();
  cache.set(key, value);
}

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('\\')));
const baseOf = (path: string) => path.slice(path.lastIndexOf('\\') + 1);

/** 目录中的图片与子目录。无法读取的目录视为空目录 */
async function listOf(directory: string) {
  const answer = await settle(() => fb.file.list(directory));
  if (!answer || answer.success === false) return { images: [], directories: [] };
  return {
    images: answer.files.filter(isScanImage).map((name) => `${directory}\\${name}`),
    directories: answer.directories,
  };
}

/**
 * 曲目附近的图片，查找范围为曲目目录、其中可能存放扫描件的子目录，以及这些子目录的下一层。
 * 曲目目录为 CD1、Disc 2 一类时，对上一级目录同样查找一遍
 */
async function imagesNear(folder: string): Promise<readonly string[]> {
  const known = listings.get(folder);
  if (known) return known;
  const images: string[] = [];
  const walk = async (directory: string, depth: number): Promise<void> => {
    const listed = await listOf(directory);
    images.push(...listed.images);
    if (depth >= 2) return;
    for (const name of listed.directories) {
      if (depth === 1 || isScanDir(name)) await walk(`${directory}\\${name}`, depth + 1);
    }
  };
  await walk(folder, 0);
  const parent = parentOf(folder);
  // 上一级为盘符根目录时不查找
  if (discOfDir(baseOf(folder)) !== null && parent.length > 2) await walk(parent, 0);
  remember(listings, folder, images);
  return images;
}

async function streamOf(path: string) {
  const answer = await settle(() => fb.media.getStreamUrl(path));
  return answer && answer.success !== false && answer.size > 0 ? answer : null;
}

/** 读取 `[from, to)` 范围内的字节 */
async function readRange(url: string, from: number, to: number, signal: AbortSignal) {
  const response = await fetch(url, { headers: { Range: `bytes=${from}-${to - 1}` }, signal });
  return response.ok ? response.arrayBuffer() : null;
}

async function sizeOf(path: string, signal: AbortSignal): Promise<ImageSize | null> {
  const stream = await streamOf(path);
  if (!stream || signal.aborted) return null;
  const read = await readRange(stream.url, 0, Math.min(stream.size, HEAD_BYTES), signal);
  if (!read) return null;
  const head = new Uint8Array(read);
  const size = imageSize(head);
  // 许多 TIFF 文件先写像素、最后写目录，目录需要另行读取
  const directory = size ? null : tiffDirectoryOf(head);
  if (directory === null || directory < head.length || directory >= stream.size) return size;
  const end = Math.min(stream.size, directory + DIRECTORY_BYTES);
  const tail = await readRange(stream.url, directory, end, signal);
  return tail && tiffSize(head, new Uint8Array(tail));
}

async function readWhole(path: string, signal: AbortSignal): Promise<Blob | null> {
  const stream = await streamOf(path);
  if (!stream) return null;
  const parts: ArrayBuffer[] = [];
  for (let from = 0; from < stream.size; from += SEGMENT_BYTES) {
    const part = await readRange(
      stream.url,
      from,
      Math.min(stream.size, from + SEGMENT_BYTES),
      signal,
    );
    if (!part) return null;
    parts.push(part);
  }
  return new Blob(parts, { type: stream.mimeType });
}

/** 在 Worker 中解码 TIFF。撤销或无法解码时为 null */
function decodeTiff(buffer: ArrayBuffer, width: number, signal: AbortSignal) {
  return new Promise<ImageBitmap | null>((resolve) => {
    const worker = new Worker(new URL('./tiffWorker.ts', import.meta.url), { type: 'module' });
    const finish = (bitmap: ImageBitmap | null) => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
      resolve(bitmap);
    };
    const abort = () => finish(null);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<unknown>) =>
      finish(event.data instanceof ImageBitmap ? event.data : null);
    worker.onerror = () => finish(null);
    const job: TiffJob = { buffer, width };
    worker.postMessage(job, [buffer]);
  });
}

/** 解码后的图片。`profile` 是一并取得的封面颜色信息，未要求取色或无法取色时为 null */
interface Decoded {
  readonly bitmap: ImageBitmap;
  readonly profile: CoverProfile | null;
}

/**
 * 用于解码 JPEG 与 PNG 的常驻 Worker 数量，轮流分配任务。快速滚动时每秒需要解码数十张封面，
 * 单个 Worker 每秒约能完成三十张的解码与取色
 */
const DECODERS = 2;
const decoders: Worker[] = [];
let turn = 0;
/** 等待结果的请求 */
const decoding = new Map<number, (decoded: Decoded | null) => void>();
let jobs = 0;

/** Worker 启动失败或出错时关闭全部 Worker，未完成的请求均以 null 完成，下次请求时重新创建 */
function resetDecoders() {
  for (const worker of decoders) worker.terminate();
  decoders.length = 0;
  for (const done of decoding.values()) done(null);
  decoding.clear();
}

function nextDecoder(): Worker {
  const reused = decoders.length === DECODERS ? decoders[turn++ % DECODERS] : undefined;
  if (reused) return reused;
  const decoder = new Worker(new URL('./imageWorker.ts', import.meta.url), { type: 'module' });
  decoders.push(decoder);
  decoder.onmessage = (event: MessageEvent<unknown>) => {
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null || !('id' in data) || !('bitmap' in data)) return;
    const bitmap = data.bitmap instanceof ImageBitmap ? data.bitmap : null;
    const profile = 'profile' in data && isCoverProfile(data.profile) ? data.profile : null;
    const done = typeof data.id === 'number' ? decoding.get(data.id) : undefined;
    if (typeof data.id === 'number') decoding.delete(data.id);
    if (done) done(bitmap && { bitmap, profile });
    else bitmap?.close();
  };
  decoder.onerror = resetDecoders;
  return decoder;
}

/** 撤销或无法解码时为 null。撤销后才完成解码的图片会立即释放 */
function decode(job: Omit<ImageJob, 'id'>, signal: AbortSignal): Promise<Decoded | null> {
  if (signal.aborted) return Promise.resolve(null);
  const decoder = nextDecoder();
  const id = jobs++;
  return new Promise((resolve) => {
    const abort = () => {
      decoding.delete(id);
      resolve(null);
    };
    signal.addEventListener('abort', abort, { once: true });
    decoding.set(id, (decoded) => {
      signal.removeEventListener('abort', abort);
      resolve(decoded);
    });
    decoder.postMessage({ ...job, id } satisfies ImageJob);
  });
}

/**
 * 在常驻 Worker 中解码 JPEG 或 PNG。提供 `size` 时缩放到该尺寸，只提供宽度时高度按比例计算。
 * 撤销或无法解码时为 null。撤销后才完成解码的图片会立即释放
 */
export function decodeImage(
  blob: Blob,
  size: { readonly width: number; readonly height?: number } | null,
  signal: AbortSignal,
): Promise<ImageBitmap | null> {
  return decode({ blob, ...size }, signal).then((decoded) => decoded?.bitmap ?? null);
}

/** 同 `decodeImage`，解码后在同一个 Worker 中缩放到边长 `sample` 的正方形并取色 */
export function decodeCover(
  blob: Blob,
  size: { readonly width: number; readonly height: number },
  sample: number,
  signal: AbortSignal,
): Promise<Decoded | null> {
  return decode({ blob, ...size, sample }, signal);
}

/** 按候选的先后读取文件头，返回第一张宽高比相符的图片。中途撤销时不缓存结果 */
async function pick(file: string, kind: ScanKind, signal: AbortSignal): Promise<Picked | null> {
  const folder = parentOf(file);
  const key = `${kind}\0${folder}`;
  const known = picks.get(key);
  if (known !== undefined) return known;
  const images = await imagesNear(folder);
  const candidates =
    kind === 'back' ? backCandidates(images) : discCandidates(images, discOfDir(baseOf(folder)));
  const fits = kind === 'back' ? isBackShape : isDiscImage;
  let found: Picked | null = null;
  for (const path of candidates) {
    const size = await sizeOf(path, signal);
    if (signal.aborted) return null;
    if (size && fits(size)) {
      found = { path, width: size.width };
      break;
    }
  }
  remember(picks, key, found);
  return found;
}

/** 读取并解码整张图片，宽度超过 `width` 像素时缩小到该宽度。`imageWidth` 是文件头中的原始宽度 */
async function decodeFile(
  path: string,
  imageWidth: number,
  width: number,
  signal: AbortSignal,
): Promise<ImageBitmap | null> {
  const blob = await readWhole(path, signal);
  if (!blob || signal.aborted) return null;
  if (/\.tiff?$/i.test(path)) return decodeTiff(await blob.arrayBuffer(), width, signal);
  return decodeImage(blob, imageWidth > width ? { width } : null, signal);
}

/**
 * 读取专辑目录中的封底或碟面扫描件，宽度超过 `width` 像素时缩小到该宽度，没有时为 null。
 * `file` 是曲目文件的本地绝对路径。识别结果按目录缓存在内存中，图片读取失败时下次重新读取
 */
export async function readScan(
  file: string,
  kind: ScanKind,
  width: number,
  signal: AbortSignal,
): Promise<ImageBitmap | null> {
  const picked = await pick(file, kind, signal);
  if (!picked || signal.aborted) return null;
  return decodeFile(picked.path, picked.width, width, signal);
}

/** 是否为碟片扫描件。将图片缩放到边长 `DISC_PROBE` 的正方形后，检测中心孔边缘的暗环。无法读取时视为不是碟片 */
async function isDisc(page: BookletPage, signal: AbortSignal): Promise<boolean> {
  const bitmap = await decodeFile(page.path, page.size.width, DISC_PROBE, signal).catch(() => null);
  if (!bitmap) return false;
  const canvas = new OffscreenCanvas(DISC_PROBE, DISC_PROBE);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context?.drawImage(bitmap, 0, 0, DISC_PROBE, DISC_PROBE);
  bitmap.close();
  if (!context) return false;
  return hubRingScore(context.getImageData(0, 0, DISC_PROBE, DISC_PROBE).data) >= DISC_RING;
}

/**
 * 查找专辑目录中的歌词本各页（规则见 `collectPages`），没有时为空表。只读取文件头，仅解码末尾可能是碟片的图片。
 * 结果按目录缓存在内存中。中途撤销或读取出错时不缓存，返回空表
 */
export async function findBooklet(
  file: string,
  signal: AbortSignal,
): Promise<readonly BookletPage[]> {
  const folder = parentOf(file);
  const known = booklets.get(folder);
  if (known) return known;
  const pages = await collectPages(
    await imagesNear(folder),
    (path) => sizeOf(path, signal),
    (page) => isDisc(page, signal),
  ).catch(() => null);
  if (!pages || signal.aborted) return [];
  remember(booklets, folder, pages);
  return pages;
}

/** 歌词本各页都无法读取时调用，将该目录记录为没有歌词本，此后菜单不再提供歌词本 */
export function dropBooklet(file: string): void {
  remember(booklets, parentOf(file), []);
}

/** 读取歌词本的一页，宽度超过 `width` 像素时缩小到该宽度。撤销或无法读取时为 null */
export function readPage(
  page: BookletPage,
  width: number,
  signal: AbortSignal,
): Promise<ImageBitmap | null> {
  return decodeFile(page.path, page.size.width, width, signal);
}
