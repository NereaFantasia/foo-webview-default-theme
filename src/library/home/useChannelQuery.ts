import { useEffect, useState } from 'react';
import type { ChannelQueryService } from './channelQuery.ts';
import { useHomeServices } from './homeContext.ts';

/** `limit` 是最多取回的曲目数，不给时取全部。屏外的卡片首次进入视口后才启用查询 */
export function useChannelQuery(limit?: number, enabled = true) {
  const home = useHomeServices();
  const [service, setService] = useState<ChannelQueryService | null>(null);
  useEffect(() => {
    if (!enabled) {
      setService(null);
      return;
    }
    const next = home.createQuery(limit);
    setService(next);
    return () => next.dispose();
  }, [home, limit, enabled]);
  return service;
}
