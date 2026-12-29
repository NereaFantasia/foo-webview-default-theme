import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState, type RefObject } from 'react';
import { useService } from '../kit/useService.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import { onlineListKey, onlineListsKey } from './onlineLists.ts';

/**
 * 艺人页上的头像地址，还没取到或这位艺人没有头像时为 null
 * `element` 进入视口且 `active` 为真后才取艺人资料，与页头、艺人页共用一份
 */
export function useArtistAvatar(
  artist: MusicRef | null,
  element: RefObject<Element | null>,
  active = true,
): string | null {
  const lists = useService(onlineListsKey);
  const states = useAtomValueRawSync(lists.lists);
  const [seen, setSeen] = useState(false);
  const platform = artist?.platform;
  const id = artist?.id;
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const observer = new IntersectionObserver((entries) =>
      setSeen(entries.some((entry) => entry.isIntersecting)),
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
  useEffect(() => {
    if (!active || !seen || !platform || !id) return;
    return lists.want({ kind: 'artist', ref: { platform, id } });
  }, [lists, active, seen, platform, id]);
  const owner =
    platform && id
      ? states.get(onlineListKey({ kind: 'artist', ref: { platform, id } }))?.owner
      : null;
  return owner && 'avatar' in owner ? owner.avatar : null;
}
