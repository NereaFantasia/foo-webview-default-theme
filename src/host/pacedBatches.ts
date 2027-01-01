/** 头一批的条数。单条的耗时未知，网络盘上可达几毫秒到几十毫秒，先用小批量测出来 */
const FIRST_BATCH = 10;
/** 每批在宿主主线程上占用的目标时长，毫秒 */
const TARGET_MS = 30;
const MAX_BATCH = 2000;
/** 批间停顿的上限，毫秒 */
const MAX_PAUSE_MS = 500;

/**
 * 分批调用宿主按路径或句柄逐条处理的接口。宿主在主线程上为每一条访问文件系统，网络盘上每条都有几次网络往返，
 * 处理完一批之前窗口不响应操作。批量按上一批的实际耗时换算，每批约占 `TARGET_MS`；批间停顿与上一批等长，
 * 主线程因此至少有一半时间可以处理其他事务
 *
 * 每批依次交给 `run`，`run` 答假时停止并答假
 */
export async function pacedBatches<T>(
  items: readonly T[],
  run: (batch: readonly T[]) => Promise<boolean>,
): Promise<boolean> {
  let size = FIRST_BATCH;
  let at = 0;
  while (at < items.length) {
    const batch = items.slice(at, at + size);
    const began = performance.now();
    if (!(await run(batch))) return false;
    const elapsed = Math.max(1, performance.now() - began);
    at += batch.length;
    size = Math.min(MAX_BATCH, Math.max(1, Math.round((batch.length * TARGET_MS) / elapsed)));
    if (at < items.length)
      await new Promise((resolve) => setTimeout(resolve, Math.min(elapsed, MAX_PAUSE_MS)));
  }
  return true;
}
