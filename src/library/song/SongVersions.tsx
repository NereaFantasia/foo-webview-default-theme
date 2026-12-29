import { Button } from '@fluentui/react-components';
import { ColumnDoubleCompare20Regular, MoreHorizontal16Regular } from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useState } from 'react';
import { trackPathOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { LIBRARY_SOURCE } from '../../playback/playbackSource.ts';
import { playingAudibleAtom, playingTrackKeyAtom } from '../../playback/playingTrack.ts';
import { durationText } from '../../table/cellText.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { CoverPlay } from '../../track/CoverPlayKey.tsx';
import { beginTrackDrag } from '../../track/drop/beginTrackDrag.ts';
import { dropsKey } from '../../track/drop/drops.ts';
import { InfoMore, InfoSection } from '../../track/info/InfoParts.tsx';
import { trackActionsKey } from '../../track/trackActions.ts';
import {
  TopTrackButton,
  TopTrackEnd,
  TopTrackItem,
  TopTrackText,
} from '../detail/TopTrackList.tsx';
import { albumArtwork } from '../SongArt.tsx';
import { dragTracks } from '../trackDrag.ts';
import { SongCompare } from './SongCompare.tsx';
import styles from './SongVersions.module.css';

/** 收起时显示的曲目数 */
const SHOWN = 5;

/** 「其他版本」：同一位艺人的现场、重录与别的专辑里的同名曲。双击或点封面上的播放键播放，点曲名去它的单曲页 */
export function SongVersions({
  track,
  versions,
  onPlayFrom,
  onMenu,
}: {
  /** 页面上的这一首，对比时排在第一行 */
  readonly track: LibraryTrack;
  readonly versions: Atom<readonly LibraryTrack[]>;
  readonly onPlayFrom: (track: LibraryTrack, seconds: number) => void;
  readonly onMenu: (track: LibraryTrack, at: TablePoint) => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const trackActions = useService(trackActionsKey);
  const playingKey = useAtomValueRawSync(playingTrackKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const drops = useService(dropsKey);
  const rows = useAtomValueRawSync(versions);
  const [all, setAll] = useState(false);
  const [comparing, setComparing] = useState(false);
  const controls = useViewControlStyles();
  if (!rows.length) return null;
  return (
    <InfoSection
      title={t('song.versions')}
      name="versions"
      action={
        <Button
          size="small"
          className={controls.field}
          icon={<ColumnDoubleCompare20Regular />}
          onClick={() => setComparing(true)}
        >
          {t('song.compare')}
        </Button>
      }
    >
      <ul className={styles.list}>
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => {
          const play = () => void trackActions.playPaths([trackPathOf(row)], 0, LIBRARY_SOURCE);
          const playing = trackKeyOf(row) !== playingKey ? 'none' : audible ? 'active' : 'paused';
          return (
            <TopTrackItem
              key={row.handle}
              more={
                <Tooltip content={t('common.more')} relationship="label">
                  <Button
                    appearance="subtle"
                    size="small"
                    className={controls.icon}
                    icon={<MoreHorizontal16Regular />}
                    tabIndex={-1}
                    onClick={(event) => {
                      const box = event.currentTarget.getBoundingClientRect();
                      onMenu(row, { x: box.left, y: box.bottom });
                    }}
                  />
                </Tooltip>
              }
              row={
                <TopTrackButton
                  playing={playing !== 'none'}
                  draggable
                  onDragStart={(event) => beginTrackDrag(drops, event, dragTracks([row], t, row))}
                  data-press-menu
                  onDoubleClick={play}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
                    event.preventDefault();
                    play();
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    onMenu(row, { x: event.clientX, y: event.clientY });
                  }}
                >
                  <CoverPlay playing={playing} onPlay={play}>
                    {albumArtwork(row, 40)}
                  </CoverPlay>
                  <TopTrackText
                    title={row.title}
                    to={{ kind: 'song', song: row }}
                    sub={row.album}
                  />
                  <TopTrackEnd>
                    <span className={styles.year}>{/\d{4}/.exec(row.date)?.[0]}</span>
                    <span className={styles.format}>
                      {row.codec} {row.sampleRate > 0 && `${row.sampleRate / 1000} kHz`}
                    </span>
                    <span className={styles.duration}>{durationText(row.duration)}</span>
                  </TopTrackEnd>
                </TopTrackButton>
              }
            />
          );
        })}
      </ul>
      {rows.length > SHOWN && (
        <InfoMore
          open={all}
          more={t('song.allVersions', { count: rows.length })}
          less={t('trackInfo.showLess')}
          onToggle={setAll}
        />
      )}
      {comparing && (
        <SongCompare
          track={track}
          versions={rows}
          t={t}
          onPlayFrom={onPlayFrom}
          onClose={() => setComparing(false)}
        />
      )}
    </InfoSection>
  );
}
