import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createPageImages } from '../../../../src/immersive/jewel-case/bookletImages.ts';
import type { ImageJob } from '../../../../src/immersive/jewel-case/imageWorker.ts';
import { imageSize } from '../../../../src/immersive/jewel-case/scanArt.ts';
import {
  dropBooklet,
  findBooklet,
  readScan,
} from '../../../../src/immersive/jewel-case/scanFolder.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

/** 令牌地址单次响应的上限，2 MiB */
const SEGMENT = 2 * 1024 * 1024;

/** 只包含文件头的 PNG，以零填充到 `length` 字节 */
function png(width: number, height: number, length = 64): Uint8Array {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** 解码结果，只记录尺寸与字节数 */
class FakeBitmap {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly bytes: number,
  ) {}
  close() {}
}

/** 在当前线程中运行的解码 Worker。按任务指定的宽度缩放，无法解码时返回 null */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(job: ImageJob) {
    void createImageBitmap(job.blob, job.width === undefined ? {} : { resizeWidth: job.width })
      .catch(() => null)
      .then((bitmap) => this.onmessage?.({ data: { id: job.id, bitmap } }));
  }
  terminate() {}
}

/**
 * 按 `tree`（目录对应的文件名与内容、子目录名）响应列目录与令牌地址的请求。读取图片时与宿主的限制相同：
 * 请求必须带 Range，单段不超过 2 MiB。解码结果的尺寸取自文件头，指定 `resizeWidth` 时等比缩小
 */
function setup(
  tree: Record<string, { readonly files?: Record<string, Uint8Array>; readonly dirs?: string[] }>,
) {
  const host = installFakeHost();
  const files = new Map<string, Uint8Array>();
  for (const [directory, entry] of Object.entries(tree)) {
    for (const [name, bytes] of Object.entries(entry.files ?? {}))
      files.set(`${directory}\\${name}`, bytes);
  }
  host.answer('file.list', (params) => {
    const entry = tree[String(params['path'])];
    if (!entry) return hostFailure('NOT_FOUND');
    const names = Object.keys(entry.files ?? {});
    return { success: true, files: names, directories: entry.dirs ?? [], items: names };
  });
  host.answer('media.getStreamUrl', (params) => {
    const path = String(params['path']);
    const bytes = files.get(path);
    if (!bytes) return hostFailure('NOT_FOUND');
    return {
      success: true,
      url: `https://media.test/${encodeURIComponent(path)}`,
      size: bytes.length,
      mimeType: 'image/png',
    };
  });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const bytes = files.get(decodeURIComponent(url.slice('https://media.test/'.length)));
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('Range') ?? '');
    if (!bytes || !range) return Promise.resolve(new Response(null, { status: 416 }));
    const from = Number(range[1]);
    const to = Number(range[2]) + 1;
    if (to - from > SEGMENT) return Promise.resolve(new Response(null, { status: 416 }));
    return Promise.resolve(new Response(bytes.slice(from, to), { status: 206 }));
  });
  vi.stubGlobal('ImageBitmap', FakeBitmap);
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('createImageBitmap', async (blob: Blob, options: ImageBitmapOptions = {}) => {
    const size = imageSize(new Uint8Array(await blob.arrayBuffer()));
    if (!size) throw new Error('undecodable');
    const scale = options.resizeWidth ? options.resizeWidth / size.width : 1;
    return new FakeBitmap(size.width * scale, size.height * scale, blob.size);
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
}

const read = (file: string, kind: 'back' | 'disc', width = 1280) =>
  readScan(file, kind, width, new AbortController().signal);

describe('专辑文件夹里的扫描件', () => {
  it('CD1 目录的曲目到上一级的 Scans 里找，封底取宽高比对得上的最后一张', async () => {
    setup({
      'E:\\A': { dirs: ['CD1', 'CD2', 'Scans'] },
      'E:\\A\\CD1': { files: {} },
      'E:\\A\\Scans': {
        files: {
          'Image01.png': png(1000, 1000),
          'Image02.png': png(1200, 960),
          'Image03.png': png(1240, 960),
          'Image04.png': png(800, 1200),
        },
      },
    });
    expect(await read('E:\\A\\CD1\\01.flac', 'back')).toMatchObject({ width: 1240 });
  });

  it('文件名带 back 的封底优先', async () => {
    setup({
      'E:\\B': { files: { 'Back.png': png(650, 500), 'Image09.png': png(625, 500) } },
    });
    expect(await read('E:\\B\\01.flac', 'back')).toMatchObject({ width: 650 });
  });

  it('碟面按曲目目录的碟号配，扫描件在扫描目录的下一层也找得到', async () => {
    setup({
      'E:\\C': { dirs: ['Disc 1', 'Disc 2', 'Scans'] },
      'E:\\C\\Disc 2': { files: {} },
      'E:\\C\\Scans': { dirs: ['Discs'] },
      'E:\\C\\Scans\\Discs': { files: { 'Disc1.png': png(500, 500), 'Disc2.png': png(510, 510) } },
    });
    expect(await read('E:\\C\\Disc 2\\01.flac', 'disc')).toMatchObject({ width: 510 });
  });

  it('大于 2 MiB 的扫描件分段读完再解码，宽了缩到上限', async () => {
    const big = png(2600, 2000, SEGMENT * 2 + 1000);
    setup({ 'E:\\D': { files: { 'Back.png': big } } });
    expect(await read('E:\\D\\01.flac', 'back')).toMatchObject({
      width: 1280,
      bytes: big.length,
    });
  });

  it('没有像封底的图时为 null', async () => {
    setup({ 'E:\\E': { files: { 'cover.png': png(500, 500), 'Image01.png': png(500, 700) } } });
    expect(await read('E:\\E\\01.flac', 'back')).toBeNull();
  });
});

describe('歌词本', () => {
  const signal = () => new AbortController().signal;

  it('在扫描目录里只读文件头认页；页图全读不出来、记成没有歌词本后不再给出', async () => {
    setup({
      'E:\\F': { dirs: ['Scans'] },
      'E:\\F\\Scans': {
        files: {
          'Image01.png': png(1000, 1000),
          'Image02.png': png(2000, 1000),
          'Image03.png': png(400, 1200),
          'Image04.png': png(1000, 1000),
        },
      },
    });
    const pages = await findBooklet('E:\\F\\01.flac', signal());
    expect(pages.map((page) => page.path)).toEqual([
      'E:\\F\\Scans\\Image01.png',
      'E:\\F\\Scans\\Image02.png',
    ]);
    dropBooklet('E:\\F\\01.flac');
    expect(await findBooklet('E:\\F\\02.flac', signal())).toEqual([]);
  });

  it('页图按单子的先后读、按要的宽度缩；单子外的页释放，读不出来的记下', async () => {
    setup({ 'E:\\G': { files: { 'a.png': png(3000, 1500) } } });
    const pages = [
      { path: 'E:\\G\\a.png', size: { width: 3000, height: 1500 }, shape: 'spread' as const },
      { path: 'E:\\G\\gone.png', size: { width: 1000, height: 1000 }, shape: 'single' as const },
    ];
    const busy: boolean[] = [];
    const images = createPageImages(
      pages,
      () => undefined,
      (next) => busy.push(next),
    );
    images.want([
      { page: 0, width: 1080 },
      { page: 1, width: 540 },
    ]);
    await vi.waitFor(() => expect(images.failed(1)).toBe(true));
    expect(images.bitmap(0)).toMatchObject({ width: 1080 });
    expect(images.dead).toBe(false);
    expect(busy).toEqual([true, false]);
    images.want([{ page: 1, width: 540 }]);
    expect(images.bitmap(0)).toBeNull();
    expect(images.dead).toBe(true);
  });
});
