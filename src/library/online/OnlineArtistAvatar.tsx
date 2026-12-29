import { useRef } from 'react';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import { useArtistAvatar } from '../../playback/useArtistAvatar.ts';
import type { MusicRef } from '../../server/musicObjects.ts';
import { ARTIST_AVATAR, ArtistAvatar } from '../detail/ArtistRow.tsx';

/**
 * 在线艺术家头像组件
 * 专辑元数据不包含艺人头像，仅在激活且进入视口时按需发起艺人详情拉取并复用缓存，就绪前展示占位
 */
export function OnlineArtistAvatar({
  artist,
  active,
}: {
  readonly artist: MusicRef | null;
  readonly active: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const avatar = useArtistAvatar(artist, element, active);
  return (
    <ArtistAvatar
      ref={element}
      src={
        avatar ? onlineCoverUrl(avatar, ARTIST_AVATAR * (globalThis.devicePixelRatio || 1)) : null
      }
    />
  );
}
