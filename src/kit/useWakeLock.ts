import { useEffect } from 'react';

/** `active` 为真且页面可见时保持屏幕常亮。系统的电源策略可以拒绝，这时不影响其他行为 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let disposed = false;
    let pending = false;
    let lock: WakeLockSentinel | null = null;
    async function refresh(): Promise<void> {
      if (document.visibilityState !== 'visible') {
        await lock?.release().catch(() => {});
        lock = null;
        return;
      }
      if (disposed || pending || (lock && !lock.released)) return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (disposed || document.visibilityState !== 'visible') await next.release();
        else lock = next;
      } catch {
        // 被电源策略拒绝时屏幕照常熄灭
      } finally {
        pending = false;
      }
    }
    const onVisibility = () => void refresh();
    document.addEventListener('visibilitychange', onVisibility);
    void refresh();
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
