import { Button } from '@fluentui/react-components';
import { MoreHorizontal24Regular, Pause20Filled, Play20Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { InfoCopyContext } from '../../track/info/InfoCopy.tsx';
import { ArtistRow, type ArtistEntry } from '../detail/ArtistRow.tsx';
import {
  DETAIL_COVER_NARROW,
  DetailCoverFrame,
  DetailHeader,
  useDetailHeaderStyles,
} from '../detail/DetailHeader.tsx';
import type { DetailChip } from '../detail/DetailChips.tsx';
import { playbackPausedAtom } from '../playingAlbum.ts';

/** 封面的边长，CSS 像素。比专辑页的小，首屏能看到歌词与声音 */
export const SONG_COVER = 280;

export interface SongHeaderProps {
  readonly title: string;
  /** 平台给的译名或说明 */
  readonly translation?: string | null | undefined;
  /** 曲名后面的标记 */
  readonly mark?: ReactNode;
  readonly cover: string;
  /** 叠在封面上的动态封面 */
  readonly motion?: ReactNode;
  readonly narrow: boolean;
  readonly artists: readonly ArtistEntry[];
  renderAvatar(artist: ArtistEntry, active: boolean): ReactNode;
  readonly chips: readonly DetailChip[];
  /** 正在播放的就是这一首 */
  readonly playing: boolean;
  /** 读到曲目之前各键都不可用 */
  readonly usable: boolean;
  /** 放在「更多」前面的键，收 `className` 与同排的键同一份样式 */
  extraKeys?(className: string): ReactNode;
  onPlay(): unknown;
  onMenu(at: TablePoint): void;
}

/** 单曲页的页头，骨架与专辑页相同；专辑、时长与格式各有自己的版块，胶囊里不写 */
export function SongHeader(props: SongHeaderProps) {
  const { title, cover, narrow, artists, playing, usable } = props;
  const t = useAtomValueRawSync(translateAtom);
  const classes = useDetailHeaderStyles();
  const playback = useService(playbackKey);
  const paused = useAtomValueRawSync(playbackPausedAtom);
  const copy = useContext(InfoCopyContext);
  return (
    <DetailHeader
      cover={
        <DetailCoverFrame size={narrow ? DETAIL_COVER_NARROW : SONG_COVER} src={cover}>
          {props.motion}
        </DetailCoverFrame>
      }
      title={title}
      translation={props.translation}
      mark={props.mark}
      subtitle={
        artists.length > 0 && <ArtistRow artists={artists} renderAvatar={props.renderAvatar} />
      }
      chips={props.chips}
      play={
        <PrimaryPlayButton
          raised
          className={classes.action}
          shape="circular"
          icon={playing && !paused ? <Pause20Filled /> : <Play20Filled />}
          disabled={!usable}
          data-song-play
          onClick={() => (playing ? playback.playOrPause() : props.onPlay())}
        >
          {t(playing ? (paused ? 'album.tileResume' : 'album.tilePause') : 'album.play')}
        </PrimaryPlayButton>
      }
      more={
        <>
          {props.extraKeys?.(classes.key)}
          <Tooltip content={t('common.more')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={classes.key}
              icon={<MoreHorizontal24Regular />}
              disabled={!usable}
              data-song-more
              data-key-shell
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                props.onMenu({ x: box.left, y: box.bottom });
              }}
            />
          </Tooltip>
        </>
      }
      narrow={narrow}
      copy={copy}
    />
  );
}
