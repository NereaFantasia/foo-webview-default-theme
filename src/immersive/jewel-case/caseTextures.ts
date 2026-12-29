import type { PrintAlbum } from './print/printBack.ts';
import type { PrintColors } from './print/printColors.ts';

/** 书脊上有封面裁片。即使专辑同名，图源、解码尺寸或配色不同也不能共用印刷品 */
export function spineKey(
  album: Pick<PrintAlbum, 'title' | 'artist'>,
  cover: {
    readonly url: string;
    readonly side: number;
    readonly colors?: PrintColors | undefined;
  } | null,
): string {
  return JSON.stringify([album.title, album.artist, cover?.url, cover?.side, cover?.colors]);
}

export interface TextureLease<T> {
  readonly value: T;
  /** 印刷结束前仍要读取原图，持有它的盒子可能已经离场 */
  retain(): TextureLease<T>;
  release(): void;
}

/**
 * 同一舞台内共用解码任务或做旧贴图，最后一个使用者离开时取消任务或释放显存。
 * 只有首次申请需要占用本帧的读取或上传名额。名额不足时 create 返回 null，下一帧重试
 */
export function createTexturePool<T extends { dispose(): void }>() {
  interface Entry {
    readonly value: T;
    users: number;
  }
  const live = new Map<string, Entry>();

  function hold(key: string, entry: Entry): TextureLease<T> {
    entry.users++;
    let released = false;
    return {
      value: entry.value,
      retain() {
        if (released) throw new Error('不能继续使用已归还的贴图');
        return hold(key, entry);
      },
      release() {
        if (released) return;
        released = true;
        entry.users--;
        if (entry.users) return;
        live.delete(key);
        entry.value.dispose();
      },
    };
  }

  return (key: string, create: () => T | null): TextureLease<T> | null => {
    const current = live.get(key);
    if (current) return hold(key, current);
    const value = create();
    if (!value) return null;
    const entry = { value, users: 0 };
    live.set(key, entry);
    return hold(key, entry);
  };
}
