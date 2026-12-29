import { MusicNote2Regular } from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useEffect, useMemo, useState } from 'react';
import { AnimatedCoverImage } from '../../covers/AnimatedCoverImage.tsx';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { CoverLayers } from '../../playback/now-playing/CoverLayers.tsx';
import type { TrackSwap } from '../../playback/now-playing/trackSwap.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { useQueueCover } from '../../playback/queue/useQueueCover.ts';
import styles from './TrackInfoPanel.module.css';

/** 换曲后新封面的地址晚一点才到，这段时间留着上一首的封面，毫秒 */
const HOLD_MS = 1000;

/** 信息页的封面，换曲时新图淡入盖住旧图 */
export function TrackInfoArtwork({ track }: { readonly track: Track }) {
  // 普通网络流不向宿主要图；在线曲目经取图接口拿上游封面
  const stream = trackOrigin(track.path) === 'stream';
  const url = useQueueCover(stream ? '' : track.handle, true);
  const key = trackKeyOf(track);
  const [failed, setFailed] = useState<string | null>(null);
  const [held, setHeld] = useState(url);
  if (url && url !== held) setHeld(url);
  useEffect(() => {
    if (url) return;
    const timer = setTimeout(() => setHeld(null), HOLD_MS);
    return () => clearTimeout(timer);
  }, [url, key]);
  const shown = stream || (url && url === failed) ? null : (url ?? held);

  // 换了曲目、封面从无到有或从有到无时淡变；同一首换成更清晰的图直接换
  const subject = `${key}|${shown !== null}`;
  const [change, setChange] = useState({ subject, serial: 0 });
  if (change.subject !== subject) setChange({ subject, serial: change.serial + 1 });
  const swap = useMemo<TrackSwap>(
    () => ({ serial: change.serial, kind: 'enter', direction: 'none', sameCover: false, at: 0 }),
    [change.serial],
  );
  return (
    <>
      <CoverLayers
        className={styles.artwork}
        url={shown}
        shape="bar"
        swap={swap}
        placeholder={<MusicNote2Regular />}
        onBroken={setFailed}
      />
      <AnimatedCoverImage track={track} layout="stack" fit="cover" />
    </>
  );
}
