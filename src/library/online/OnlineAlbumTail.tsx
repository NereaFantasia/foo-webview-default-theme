import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { MusicAlbum, MusicTrack } from '../../server/musicObjects.ts';
import type { MusicAlbumAbout } from '../../server/musicProtocol.ts';
import { InfoSections } from '../../track/info/InfoParts.tsx';
import { VIDEO_GRID_SHAPE } from '../cover-tile/VideoTile.tsx';
import { RailSection } from '../home/RailSection.tsx';
import { usePlayVideo } from '../search/online/usePlayMv.ts';
import { OnlineObjectMenu } from '../search/online/OnlineObjectMenu.tsx';
import { OnlineAlbumTile, OnlinePlaylistTile, refKey } from '../search/online/OnlineTiles.tsx';
import { OnlineTrackMenu, type OnlineTrackMenuProps } from '../search/online/OnlineTrackMenu.tsx';
import { OnlineVideoTrackTile } from '../search/online/OnlineVideoTiles.tsx';
import { useOnlineTileActions } from '../search/online/useOnlineTileActions.ts';
import styles from './OnlineAlbumTail.module.css';

/** 专辑页曲目表下面的一截：厂牌与版权行，再是其他版本、MV、同一艺人的更多作品、收录它的歌单与相似专辑 */
export function OnlineAlbumTail({
  album,
  about,
  setNotice,
}: {
  readonly album: MusicAlbum;
  readonly about: MusicAlbumAbout;
  setNotice(notice: MessageKey | null): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { tileActions, menu, closeMenu } = useOnlineTileActions(setNotice);
  const playVideo = usePlayVideo(setNotice);
  const [videoMenu, setVideoMenu] = useState<OnlineTrackMenuProps['menu']>(null);
  const watch = (video: MusicTrack) => {
    setNotice(null);
    void playVideo(video);
  };
  const [artist] = album.artists;
  const year = (item: MusicAlbum, side: number) => (
    <OnlineAlbumTile
      album={item}
      size={side}
      detail={item.releaseDate?.slice(0, 4) ?? ''}
      {...tileActions(item)}
    />
  );
  return (
    <>
      {(about.label || about.copyright) && (
        <div className={styles.credits} data-album-credits>
          {about.label && (
            <div>
              <span className={styles.caption}>{t('trackInfo.label')}</span>
              {about.label}
            </div>
          )}
          {about.copyright && <div>{about.copyright}</div>}
        </div>
      )}
      <InfoSections className={styles.sections}>
        <RailSection
          name="versions"
          title={t('onlineList.versions')}
          items={about.versions}
          keyOf={refKey}
          render={year}
        />
        <RailSection
          name="videos"
          title={t('onlineList.mvs')}
          items={about.videos}
          size={VIDEO_GRID_SHAPE.size}
          keyOf={refKey}
          render={(video) => (
            <OnlineVideoTrackTile
              track={video}
              onPlay={() => watch(video)}
              onMenu={(at) => setVideoMenu({ at, tracks: [video], modal: true })}
            />
          )}
        />
        <RailSection
          name="more"
          title={artist ? t('onlineList.moreBy', { name: artist.name }) : t('onlineList.more')}
          items={about.more}
          keyOf={refKey}
          render={year}
        />
        <RailSection
          name="playlists"
          title={t('onlineList.appearsOn')}
          items={about.playlists}
          keyOf={refKey}
          render={(playlist, side) => (
            <OnlinePlaylistTile playlist={playlist} size={side} {...tileActions(playlist)} />
          )}
        />
        <RailSection
          name="similar"
          title={t('onlineList.similar')}
          items={about.similar}
          keyOf={refKey}
          render={(item, side) => (
            <OnlineAlbumTile album={item} size={side} {...tileActions(item)} />
          )}
        />
      </InfoSections>
      <OnlineObjectMenu menu={menu} onClose={closeMenu} onFailed={setNotice} />
      <OnlineTrackMenu
        menu={videoMenu}
        onClose={() => setVideoMenu(null)}
        onPlay={([video]) => video && watch(video)}
        onQueued={(ok) => setNotice(ok ? null : 'online.queueFailed')}
      />
    </>
  );
}
