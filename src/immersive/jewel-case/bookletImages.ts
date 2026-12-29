import type { BookletPage } from './booklet.ts';
import { readPage } from './scanFolder.ts';

/** 需要读取的一页及其宽度（像素），`Infinity` 表示原图 */
export interface PageWant {
  readonly page: number;
  readonly width: number;
}

/**
 * 管理歌词本各页的图片。按 `want` 给出的次序逐张读取，不在列表中的页立即释放。
 * 读取失败的页不再重试：已有较小图片的保留该图片，没有图片的标记为失败，界面显示素色纸。
 * 仍有页需要读取时 `onBusy` 传入 true，盒子应据此暂停读图
 */
export function createPageImages(
  pages: readonly BookletPage[],
  onChange: () => void,
  onBusy: (busy: boolean) => void,
) {
  const held = new Map<number, { readonly width: number; readonly bitmap: ImageBitmap }>();
  /** 页 → 读取失败时请求的宽度 */
  const tried = new Map<number, number>();
  const failed = new Set<number>();
  let wants: readonly PageWant[] = [];
  let reading: { readonly page: number; readonly controller: AbortController } | null = null;
  let busy = false;

  const satisfied = ({ page, width }: PageWant) =>
    failed.has(page) || (held.get(page)?.width ?? 0) >= width || (tried.get(page) ?? 0) >= width;

  function setBusy(next: boolean) {
    if (busy === next) return;
    busy = next;
    onBusy(next);
  }

  function pump() {
    if (reading) return;
    const next = wants.find((want) => !satisfied(want));
    const page = next && pages[next.page];
    setBusy(Boolean(page));
    if (!next || !page) return;
    const controller = new AbortController();
    reading = { page: next.page, controller };
    void readPage(page, next.width, controller.signal)
      .catch(() => null)
      .then((bitmap) => {
        if (reading?.controller !== controller) {
          bitmap?.close();
          return;
        }
        reading = null;
        if (bitmap) {
          held.get(next.page)?.bitmap.close();
          held.set(next.page, { width: next.width, bitmap });
        } else if (held.has(next.page)) tried.set(next.page, next.width);
        else failed.add(next.page);
        onChange();
        pump();
      });
  }

  return {
    /** 更新读取列表，按次序读取。不在列表中的页会释放，正在读取的页不在列表中时撤销读取 */
    want(next: readonly PageWant[]) {
      wants = next;
      const kept = new Set(next.map((want) => want.page));
      for (const [page, entry] of held) {
        if (kept.has(page)) continue;
        entry.bitmap.close();
        held.delete(page);
      }
      if (reading && !kept.has(reading.page)) {
        reading.controller.abort();
        reading = null;
      }
      pump();
    },
    /** 该页当前的图片，尚未读取时为 null */
    bitmap: (page: number): ImageBitmap | null => held.get(page)?.bitmap ?? null,
    failed: (page: number): boolean => failed.has(page),
    /** 列表中的页是否全部读取失败，此时应按没有歌词本处理 */
    get dead(): boolean {
      return wants.length > 0 && wants.every((want) => failed.has(want.page));
    },
    dispose() {
      reading?.controller.abort();
      reading = null;
      wants = [];
      for (const entry of held.values()) entry.bitmap.close();
      held.clear();
      setBusy(false);
    },
  };
}

export type PageImages = ReturnType<typeof createPageImages>;
