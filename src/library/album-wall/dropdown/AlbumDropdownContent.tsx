import { Button, mergeClasses, Spinner } from '@fluentui/react-components';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import {
  CalendarLtr16Regular,
  ChevronRight24Regular,
  Guitar16Regular,
  MoreHorizontal24Regular,
  Pause20Filled,
  Play20Filled,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { memo } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { PrimaryPlayButton } from '../../../theme/PrimaryPlayButton.tsx';
import { pluralAtom } from '../../../i18n/plural.ts';
import styles from './AlbumDropdown.module.css';
import { DropdownCover } from './AlbumDropdownArt.tsx';
import { AlbumDropdownTracks } from './AlbumDropdownTracks.tsx';
import { albumDetailPendingAtom } from '../../album-detail/albumDetailOpen.ts';
import { dropdownTracksAtom } from './albumDropdownTracks.ts';
import type { MenuPoint } from '../../albumMenu.ts';
import type { TracksMemory } from './useTracksMemory.ts';
import {
  albumArtistOf,
  albumKeyOf,
  albumYearOf,
  type Album,
} from '../../../host/libraryContract.ts';
import { playbackPausedAtom, playingAlbumKeyAtom } from '../../playingAlbum.ts';
import { AlbumColorTheme } from '../../AlbumColorTheme.tsx';
import { useService } from '../../../kit/useService.ts';
import { beginTrackDrag } from '../../../track/drop/beginTrackDrag.ts';
import { dropsKey } from '../../../track/drop/drops.ts';
import { albumsKey } from '../../albumServices.ts';
import { dragTracks } from '../../trackDrag.ts';
import { playbackKey } from '../../../playback/playbackContract.ts';
import { albumDetailKey } from '../../album-detail/albumDetail.ts';
import { ObjectLink } from '../../../nav/ObjectLink.tsx';
import { albumArtistLink } from '../../../track/trackLinks.ts';
import { DetailChips } from '../../detail/DetailChips.tsx';
import { useDetailHeaderStyles } from '../../detail/DetailHeader.tsx';
import { dropdownFrame, dropdownTracksWidth } from '../albumDropdown.ts';
import { colorSchemeAtom } from '../../../theme/colorScheme.ts';
import { useKeyTrayVarStyles } from '../../../theme/keyTray.ts';

export interface AlbumDropdownContentProps {
  readonly album: Album;
  /** 展开动画过渡中状态（动效完成前暂缓展示骨架屏） */
  readonly moving: boolean;
  /** 异步加载遮罩态：同排切换专辑等待曲目期间压暗并呈现加载指示器 */
  readonly dim: boolean;
  /** 面板的宽与高，CSS 像素：曲目区的宽与最多露出的高按它们算 */
  readonly panelWidth: number;
  readonly panelHeight: number;
  /** 同排切换专辑：正换进来、正换出去的一份。封面盖着旧的淡入，其余各自错开淡变，由 `AlbumDropdown` 逐帧推进 */
  readonly enter: boolean;
  readonly leave: boolean;
  /** 与封面墙交接曲目区的样子；正收起的与正被换下去的给 null */
  readonly memory: TracksMemory | null;
  /** 触发专辑或曲目快捷操作菜单回调 */
  readonly onMenu: (point: MenuPoint) => void;
}

/**
 * 专辑墙下拉卡片的内容：封面右边上面是头部（专辑名，艺人与信息块，动作键），下面是曲目区。
 * 视口重排期间保持内容实例稳定
 */
export const AlbumDropdownContent = memo(function AlbumDropdownContent(
  props: AlbumDropdownContentProps,
) {
  const { album, onMenu } = props;
  const t = useAtomValueRawSync(translateAtom);
  const header = useDetailHeaderStyles();
  // 键的质感变量在挂的那一层取强调色，挂在封面主题里面才是这张封面的颜色
  const keyVars = useKeyTrayVarStyles();
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const albums = useService(albumsKey);
  const playback = useService(playbackKey);
  const drops = useService(dropsKey);
  const albumDetail = useService(albumDetailKey);
  const key = albumKeyOf(album);
  const pending = useAtomValueRawSync(albumDetailPendingAtom);
  const opening = pending?.key === key && pending.origin === 'dropdown';
  const tracksState = useAtomValueRawSync(dropdownTracksAtom);
  const tracks = tracksState.tracks.get(key) ?? null;
  const playing = useAtomValueRawSync(playingAlbumKeyAtom) === key;
  const paused = useAtomValueRawSync(playbackPausedAtom);
  const codecs = [...new Set((tracks ?? []).map((track) => track.codec).filter(Boolean))];
  const total = tracks?.length ?? album.trackCount;
  const seconds = tracks ? tracks.reduce((sum, track) => sum + track.duration, 0) : album.duration;
  // 总时长按分钟四舍五入，写成「44 分钟」「2 小时 5 分钟」
  const minutes = Math.round(Math.max(0, seconds) / 60);
  const span =
    minutes >= 60
      ? t('album.dropdownHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : t('album.dropdownMinutes', { minutes });
  const playLabel = playing
    ? t(paused ? 'album.tileResume' : 'album.tilePause')
    : t('album.tilePlay');
  const openMenu = (point: MenuPoint) => {
    void albums.menu.prepare([album]);
    onMenu(point);
  };
  const chips = [
    { text: albumYearOf(album), icon: <CalendarLtr16Regular /> },
    { text: album.genre, icon: <Guitar16Regular /> },
    ...codecs.map((codec) => ({ text: codec })),
  ];
  const { padding, head } = dropdownFrame(props.panelWidth);
  const part = props.enter ? 'in' : props.leave ? 'out' : undefined;
  return (
    <AlbumColorTheme album={album}>
      <div
        className={mergeClasses(styles.content, keyVars[scheme])}
        data-leave={props.leave || undefined}
        data-dim={props.dim || undefined}
        aria-hidden={props.leave ? true : undefined}
      >
        <DropdownCover album={album} enter={props.enter} />
        <div className={styles.head} data-swap={part}>
          <div className={styles.identity}>
            <span className={styles.name} data-tip={album.name}>
              {album.name}
            </span>
            <div className={styles.facts}>
              <span className={styles.artist} data-tip={albumArtistOf(album)}>
                <ObjectLink to={albumArtistLink(album)?.ref ?? null}>
                  {albumArtistOf(album)}
                </ObjectLink>
              </span>
              <DetailChips chips={chips} oneLine />
              <span className={styles.summary}>
                {t('album.dropdownSummary', {
                  songs: t(plural(total, 'album.dropdownSongsOne', 'album.dropdownSongs'), {
                    count: total,
                  }),
                  span,
                })}
              </span>
            </div>
          </div>
          <div className={styles.keys}>
            {props.dim && (
              <Spinner size="tiny" className={styles.spinner} aria-label={t('album.loading')} />
            )}
            <PrimaryPlayButton
              raised
              className={header.action}
              shape="circular"
              icon={playing && !paused ? <Pause20Filled /> : <Play20Filled />}
              data-dropdown-play
              onClick={() => void (playing ? playback.playOrPause() : albums.actions.play(album))}
            >
              {playLabel}
            </PrimaryPlayButton>
            <Tooltip content={t('common.more')} relationship="label">
              <Button
                appearance="subtle"
                shape="circular"
                className={header.key}
                icon={<MoreHorizontal24Regular />}
                data-dropdown-more
                data-key-shell
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  openMenu({ x: box.left, y: box.bottom });
                }}
              />
            </Tooltip>
            <Tooltip content={t('album.openDetail')} relationship="label">
              <Button
                appearance="subtle"
                shape="circular"
                className={header.key}
                icon={opening ? <Spinner size="extra-tiny" /> : <ChevronRight24Regular />}
                aria-busy={opening || undefined}
                data-dropdown-detail
                onClick={() => albumDetail.open(album, 'dropdown')}
              />
            </Tooltip>
          </div>
        </div>
        <div className={styles.list} data-swap={part}>
          <AlbumDropdownTracks
            album={album}
            memory={props.memory}
            tracks={tracks}
            failed={tracksState.failed.has(key)}
            skeleton={!props.moving}
            width={dropdownTracksWidth(props.panelWidth)}
            height={props.panelHeight - 2 * padding - head}
            onPlay={(index) => void albums.actions.play(album, index)}
            onMenu={(selected, index, point, ratingStamp) => {
              void albums.menu.prepareTracks(album, selected, index, ratingStamp);
              onMenu(point);
            }}
            onDrag={(chosen, lead, event) =>
              beginTrackDrag(drops, event, dragTracks(chosen, t, lead))
            }
          />
        </div>
      </div>
    </AlbumColorTheme>
  );
});
