import { Document16Regular, MusicNote216Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useService } from '../kit/useService.ts';
import { musicStatusKey } from '../playback/musicStatus.ts';
import { PlatformMark } from '../playback/PlatformMark.tsx';
import type { MusicPlatform } from '../server/musicObjects.ts';
import { statusSource } from '../server/musicProtocol.ts';
import amllLogo from './amll.webp';
import type { LyricsSourceName } from './lyricsArchive.ts';

/** 在线音乐平台也提供的歌词，LOGO 取自它的来源包 */
const PLATFORMS: Partial<Record<LyricsSourceName, MusicPlatform>> = {
  netease: 'wy',
  kugou: 'kg',
  qq: 'tx',
  apple: 'am',
};

/** 歌词来源的标识，16 像素：平台与 AMLL 画 LOGO，内嵌与文件各用一枚图标，其余歌词库画地球 */
export function LyricsSourceIcon({ source }: { readonly source: LyricsSourceName }) {
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  if (source === 'embedded') return <MusicNote216Regular />;
  if (source === 'file') return <Document16Regular />;
  if (source === 'ttmlDb') return <PlatformMark logo={amllLogo} />;
  const platform = PLATFORMS[source];
  const logo =
    platform && read.status === 'ready'
      ? (statusSource(read.music, platform)?.brand?.logo ?? null)
      : null;
  return <PlatformMark logo={logo} />;
}
