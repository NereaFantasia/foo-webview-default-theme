import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { TruncatedText } from '../../kit/TruncatedText.tsx';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { MvKey, MvMark, TitleMarks } from '../../track/TitleMarks.tsx';
import { useTrackLinks } from '../../track/TrackCredits.tsx';
import type { LinkableTrack } from '../../track/trackLinks.ts';
import { usePlayTrackMv } from '../../track/usePlayTrackMv.ts';
import { displayTitle } from './nowPlaying.ts';
import styles from './NowPlayingTitle.module.css';

const NO_TRACK: LinkableTrack = {};

/**
 * 播放栏里的曲名：单击去它的单曲页，没有单曲页的（网络流一类）只显示。曲名后面是有 MV 的在线歌曲的 MV 标记，
 * 单击播放 MV。都只给指针用，不进 Tab 顺序，键盘走菜单的「转到单曲」与「播放 MV」。停止时写「未在播放」，
 * 放不下时按设置滚动
 */
export function NowPlayingTitle({
  track,
  className,
  mv = true,
  passive = false,
}: {
  readonly track: Track | null;
  readonly className: string;
  /** 为假时不出 MV 标记，用于放不下它的档位 */
  readonly mv?: boolean;
  /** 曲名与标记只显示，点击归所在的容器 */
  readonly passive?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { marquee } = useAtomValueRawSync(playerBarDisplayAtom);
  const { song } = useTrackLinks(track ?? NO_TRACK);
  const playMv = usePlayTrackMv(mv ? track : null);
  const title = track ? displayTitle(track) : t('player.idle');
  return (
    <span className={`${styles.line} ${className}`} data-idle={!track || undefined}>
      <TruncatedText scroll={marquee} className={styles.text} text={title}>
        {passive ? undefined : (
          <ObjectLink to={song?.ref ?? null} tabIndex={-1}>
            {title.trimStart()}
          </ObjectLink>
        )}
      </TruncatedText>
      {playMv && <TitleMarks>{passive ? <MvMark /> : <MvKey onPlay={playMv} />}</TitleMarks>}
    </span>
  );
}
