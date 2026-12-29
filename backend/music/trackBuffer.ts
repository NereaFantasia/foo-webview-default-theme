import { randomUUID } from 'node:crypto';
import { open, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';

/** 小文件在内存中按需分块。大文件只保留当前读写的块，避免预取开头时就为整首提交内存 */
const MEMORY_BYTES = 32 * 1024 * 1024;
const BLOCK_BYTES = 1024 * 1024;

export type TrackDirectory = string | (() => Promise<string>);

interface DiskFile {
  readonly path: string;
  readonly handle: FileHandle;
  size: number;
}

/** 单写多读。只有整块写入成功后才推进可读边界，续传从该边界开始 */
export class TrackBuffer {
  private readonly blocks: Buffer[] = [];
  private written = 0;

  constructor(
    readonly total: number,
    private readonly file?: DiskFile,
  ) {}

  get filled(): number {
    return this.written;
  }

  get diskBytes(): number {
    return this.file?.size ?? 0;
  }

  async append(bytes: Buffer): Promise<void> {
    const length = Math.min(bytes.length, this.total - this.written);
    for (let offset = 0; offset < length;) {
      const at = this.written + offset;
      if (this.file) {
        const { bytesWritten } = await this.file.handle.write(bytes, offset, length - offset, at);
        if (!bytesWritten) throw new Error('无法写入预取的音频');
        offset += bytesWritten;
        this.file.size = this.written + offset;
      } else {
        const index = Math.floor(at / BLOCK_BYTES);
        const start = at % BLOCK_BYTES;
        const block = (this.blocks[index] ??= Buffer.allocUnsafe(
          Math.min(BLOCK_BYTES, this.total - index * BLOCK_BYTES),
        ));
        offset += bytes.copy(block, start, offset, length);
      }
    }
    this.written += length;
  }

  /** 读取 [start, end) 的首块，内存块可直接交给响应，调用方不能改写 */
  async read(start: number, end: number): Promise<Buffer> {
    if (start < 0 || start >= end || end > this.written) throw new RangeError('音频范围越界');
    if (!this.file) {
      const index = Math.floor(start / BLOCK_BYTES);
      const block = this.blocks[index];
      if (!block) throw new Error('预取的音频块不可用');
      return block.subarray(start % BLOCK_BYTES, end - index * BLOCK_BYTES);
    }
    const bytes = Buffer.allocUnsafe(Math.min(BLOCK_BYTES, end - start));
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await this.file.handle.read(
        bytes,
        offset,
        bytes.length - offset,
        start + offset,
      );
      if (!bytesRead) throw new Error('预取的音频文件不完整');
      offset += bytesRead;
    }
    return bytes;
  }

  async close(): Promise<void> {
    this.blocks.length = 0;
    if (!this.file) return;
    const { handle, path } = this.file;
    await handle.close();
    await rm(path, { force: true });
  }
}

/** 建文件和清理期间也占名额。删除失败的文件继续计入占用，下次预取或清除时重试 */
export function createTrackStorage(directory: TrackDirectory | undefined, limit: number) {
  const files = new Set<TrackBuffer>();
  const opening = new Set<Promise<TrackBuffer | null>>();
  const closing = new Map<TrackBuffer, Promise<void>>();
  const retry = new Set<TrackBuffer>();

  function close(data: TrackBuffer): void {
    if (closing.has(data)) return;
    const pending = data.close().then(
      () => {
        retry.delete(data);
        files.delete(data);
      },
      () => {
        retry.add(data);
      },
    );
    closing.set(data, pending);
    void pending.then(() => closing.delete(data));
  }

  async function clean() {
    for (const data of retry) close(data);
    await Promise.all(closing.values());
  }

  return {
    async create(total: number, signal: AbortSignal): Promise<TrackBuffer | null> {
      if (total <= MEMORY_BYTES) return new TrackBuffer(total);
      if (!directory) return null;
      const root = typeof directory === 'string' ? directory : await directory().catch(() => null);
      if (!root || signal.aborted) return null;
      await clean();
      if (signal.aborted || files.size + opening.size >= limit) return null;
      const path = join(root, `track-${randomUUID()}.part`);
      const pending = open(path, 'wx+', 0o600).then(
        (handle) => {
          const data = new TrackBuffer(total, { path, handle, size: 0 });
          files.add(data);
          if (!signal.aborted) return data;
          close(data);
          return null;
        },
        () => null,
      );
      opening.add(pending);
      try {
        return await pending;
      } finally {
        opening.delete(pending);
      }
    },
    close,
    diskBytes() {
      let bytes = 0;
      for (const data of files) bytes += data.diskBytes;
      return bytes;
    },
    async flush() {
      await Promise.all(opening);
      await clean();
      if (retry.size) throw new Error('无法删除临时音频文件');
    },
  };
}
