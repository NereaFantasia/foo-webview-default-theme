import {
  CalendarLtr16Regular,
  Guitar16Regular,
  LocalLanguage16Regular,
  MicOff16Regular,
  VideoClip24Regular,
} from '@fluentui/react-icons';
import { Button } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo, useState } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { MotionCover } from '../../covers/MotionCover.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import type { OnlineSongSubject } from '../../nav/places.ts';
import { onlineCoverUrl, onlineKey } from '../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../playback/playback.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import { languageName } from '../../playback/AudioStreamMenu.tsx';
import type { TablePoint } from '../../table/tableItems.ts';
import { ExplicitMark } from '../../track/TitleMarks.tsx';
import { InfoVideo } from '../../track/info/InfoFormat.tsx';
import { InfoPopularity, InfoSource } from '../../track/info/InfoOnline.tsx';
import { InfoStaff } from '../../track/info/InfoStaff.tsx';
import { ChipWords } from '../detail/DetailChips.tsx';
import { FavoriteTrackKey } from '../detail/FavoriteObjectKeys.tsx';
import {
  onlineArtistEntries,
  ownerMotion,
  releaseDay,
  renderOnlineAvatar,
} from '../online/OnlineListHeader.tsx';
import { OnlineNotice } from '../online/OnlineListStatus.tsx';
import { usePlayMv } from '../search/online/usePlayMv.ts';
import { useBlockedTrack, useUnblock } from '../search/online/OnlineItems.tsx';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { OnlineTrackMenu } from '../search/online/OnlineTrackMenu.tsx';
import {
  ArtistTopSongs,
  OnlineAlbumLines,
  RelatedPlaylists,
  SimilarSongs,
  SongRelease,
  SongWiki,
  useTrackAlbum,
} from './OnlineSections.tsx';
import { onlineSongSource, type OnlineSongSession } from './onlineSongSession.ts';
import { OnlineColors } from './SongColors.tsx';
import { SongFrame, STAFF_SHOWN } from './SongFrame.tsx';
import { SONG_COVER, SongHeader } from './SongHeader.tsx';
import { SongLyrics } from './SongLyrics.tsx';
import { SongSound } from './SongTechnical.tsx';

const NO_CREDITS: MusicTrack['artists'] = [];

/** 一首在线曲目的单曲页：格式、文件与标签换成来源与音质、热度、百科、相似歌曲与相关歌单 */
export function OnlineSong({
  song,
  session,
}: {
  readonly song: OnlineSongSubject;
  readonly session: OnlineSongSession;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const player = useService(onlinePlayKey);
  const unblock = useUnblock();
  const blocked = useBlockedTrack(unblock);
  const item = useAtomValueRawSync(session.item);
  const state = useAtomValueRawSync(session.info.state);
  const read = useAtomValueRawSync(session.about);
  const playing = useAtomValueRawSync(playingOnlineKeyAtom) === onlineKey(song.ref);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [menu, setMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
  } | null>(null);
  const playMv = usePlayMv(setNotice);
  const albumOwner = useTrackAlbum(item?.album).state?.owner;
  const credits = item?.artists ?? NO_CREDITS;
  const artists = useMemo(() => onlineArtistEntries(credits), [credits]);
  const about = read.status === 'ready' ? read.value : null;
  const genres = about?.genres ?? [];
  const language =
    about?.locale === 'zxx'
      ? t('song.instrumental')
      : (languageName(about?.locale?.split('-')[0], locale) ?? about?.language);
  const title = item?.title ?? song.title;
  const cover = item?.artwork ?? null;

  const play = (tracks: readonly MusicTrack[], index: number): unknown => {
    const picked = tracks[index];
    if (!picked) return undefined;
    setNotice(null);
    return player.play(tracks, index, onlineSongSource(picked)).then((ok) => {
      if (!ok) setNotice('songs.playFailed');
    });
  };
  const queued = (ok: boolean) => setNotice(ok ? null : 'online.queueFailed');
  const openMenu = (target: MusicTrack, at: TablePoint) => setMenu({ at, tracks: [target] });
  const rows = { unblock, onPlay: play, onMenu: openMenu, onPlayMv: playMv };
  return (
    <SongFrame
      title={title}
      cover={cover ? onlineCoverUrl(cover, 256) : ''}
      session={{ ...session, online: true }}
      notice={notice && <OnlineNotice notice={notice} onDismiss={() => setNotice(null)} />}
      header={(narrow) => (
        <SongHeader
          title={title}
          translation={item?.subtitle}
          cover={cover ? onlineCoverUrl(cover, SONG_COVER * window.devicePixelRatio) : ''}
          motion={<MotionCover motion={albumOwner ? ownerMotion(albumOwner) : undefined} />}
          narrow={narrow}
          mark={item?.explicit && <ExplicitMark />}
          artists={artists}
          renderAvatar={renderOnlineAvatar}
          chips={[
            {
              text: genres.join(t('song.genreSeparator')),
              mark: genres.length > 1 ? <ChipWords words={genres} /> : undefined,
              icon: <Guitar16Regular />,
            },
            { text: releaseDay(item?.releaseDate, locale), icon: <CalendarLtr16Regular /> },
            {
              text: language ?? '',
              icon: about?.locale === 'zxx' ? <MicOff16Regular /> : <LocalLanguage16Regular />,
            },
          ]}
          playing={playing}
          usable={item !== null && !blocked(item)}
          extraKeys={(className) =>
            item && (
              <>
                <FavoriteTrackKey track={item} className={className} />
                {item.mv && (
                  <Tooltip content={t('online.playMv')} relationship="label">
                    <Button
                      appearance="subtle"
                      shape="circular"
                      className={className}
                      icon={<VideoClip24Regular />}
                      onClick={() => playMv(item)}
                    />
                  </Tooltip>
                )}
              </>
            )
          }
          onPlay={() => item && play([item], 0)}
          onMenu={(at) => item && openMenu(item, at)}
        />
      )}
      overlay={
        <OnlineTrackMenu
          menu={menu}
          onClose={() => setMenu(null)}
          onPlay={(tracks) => play(tracks, 0)}
          onQueued={queued}
          onFailed={setNotice}
        />
      }
      main={
        <>
          <SongLyrics lyrics={session.lyrics} />
          <InfoStaff
            people={(state.facts.status === 'ready' && state.facts.value.staff) || []}
            online
            grouped
            shown={STAFF_SHOWN}
          />
          {item && about && about.similar.length > 0 && (
            <SimilarSongs seed={item} tracks={about.similar} {...rows} />
          )}
          {item && about && about.similar.length === 0 && <ArtistTopSongs track={item} {...rows} />}
          {about && <RelatedPlaylists playlists={about.playlists} setNotice={setNotice} />}
        </>
      }
      side={
        <>
          {state.track && (
            <InfoSource
              track={state.track}
              playing={playing}
              specs={about?.specs}
              editions={about?.editions}
            />
          )}
          <SongSound
            {...{ state, t, locale, session }}
            tags={[]}
            bpm={about?.bpm ?? null}
            analysis={about?.analysis}
            awaiting={song.ref.platform === 'am' && read.status === 'loading'}
            duration={state.track?.duration ?? 0}
          />
          <InfoVideo state={state} t={t} locale={locale} />
          <InfoPopularity state={state} />
          {about && <SongWiki about={about} />}
          <OnlineColors t={t} locale={locale} />
          {about?.release && <SongRelease release={about.release} />}
          {item && (
            <OnlineAlbumLines track={item} unblock={unblock} onPlay={play} onMenu={openMenu} />
          )}
        </>
      }
    />
  );
}
