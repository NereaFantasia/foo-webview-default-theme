import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { useService } from '../../../kit/useService.ts';
import { platformName } from '../../../playback/musicPlatforms.ts';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import { PlatformMark } from '../../../playback/PlatformMark.tsx';
import { onlineKey } from '../../../playback/onlineTracks.ts';
import type { Translate } from '../../../i18n/translate.ts';
import type { MusicPlatform, MusicTrack } from '../../../server/musicObjects.ts';
import { statusSource } from '../../../server/musicProtocol.ts';
import styles from './ElsewhereMark.module.css';

/** 平台的 LOGO；来源包没给或状态还没读到时为 null */
export function usePlatformLogo(platform: MusicPlatform): string | null {
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  return read.status === 'ready' ? (statusSource(read.music, platform)?.brand?.logo ?? null) : null;
}

/** 置灰的行标出哪个平台有这首歌：LOGO 加名称，`short` 时只有 LOGO。悬停时写点这一行会打开哪里 */
export function ElsewhereMark({
  platform,
  short = false,
}: {
  readonly platform: MusicPlatform;
  readonly short?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const logo = usePlatformLogo(platform);
  const name = platformName(t, platform);
  return (
    <span
      className={styles.mark}
      data-elsewhere={platform}
      data-tip={t('online.openOn', { platform: name })}
      {...(short ? { role: 'img', 'aria-label': name } : {})}
    >
      <PlatformMark logo={logo} />
      {!short && name}
    </span>
  );
}

/** 曲目列表里两段各自的标题：别的平台上的歌曲排在前面，`platform` 自己的结果在后。没有补进来的歌时不分段 */
export function elsewhereHeadings(
  t: Translate,
  platform: MusicPlatform,
  added: readonly MusicTrack[],
  own: readonly MusicTrack[],
): ReadonlyMap<string, ReactNode> | undefined {
  if (!added.length) return undefined;
  const heading = (track: MusicTrack | undefined, text: string) =>
    track
      ? [
          [
            onlineKey(track.ref),
            <div key="heading" className={styles.heading}>
              {text}
            </div>,
          ] as const,
        ]
      : [];
  return new Map([
    ...heading(added[0], t('online.elsewhere')),
    ...heading(own[0], platformName(t, platform)),
  ]);
}
