import {
  CalendarLtr16Regular,
  Guitar16Regular,
  LocalLanguage16Regular,
  MicOff16Regular,
} from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useContext, useEffect, useMemo, useState } from 'react';
import { AnimatedCoverImage } from '../../covers/AnimatedCoverImage.tsx';
import { trackPathOf } from '../../host/libraryContract.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import type { Store } from '../../kit/store.ts';
import { useService } from '../../kit/useService.ts';
import {
  readSongSubject,
  type LocalSongSubject,
  type OnlineSongSubject,
  type PageProps,
} from '../../nav/places.ts';
import { playbackAtom } from '../../playback/playback.ts';
import { languageName } from '../../playback/AudioStreamMenu.tsx';
import { EditionMark } from '../../playback/now-playing/SourceBadge.tsx';
import { playbackKey, trackKeyOf } from '../../playback/playbackContract.ts';
import { LIBRARY_SOURCE } from '../../playback/playbackSource.ts';
import { playingTrackKeyAtom } from '../../playback/playingTrack.ts';
import { seekWhenReady } from '../../playback/resumePoint.ts';
import { useQueueCover } from '../../playback/queue/useQueueCover.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { InfoVideo } from '../../track/info/InfoFormat.tsx';
import { InfoStaff } from '../../track/info/InfoStaff.tsx';
import { findInfoTag, infoIdentity, infoTags } from '../../track/info/trackInfoModel.ts';
import { samePerson, trackStaff } from '../../track/info/trackStaff.ts';
import { trackActionsKey } from '../../track/trackActions.ts';
import { albumGenreLink, trackLinks } from '../../track/trackLinks.ts';
import { useAlbumArtistPhoto } from '../album-detail/useAlbumArtistPhoto.ts';
import { albumListKey } from '../album-list/albumList.ts';
import { ArtistAvatar, type ArtistEntry } from '../detail/ArtistRow.tsx';
import { TrackMenu } from '../TrackMenu.tsx';
import { OnlineSong } from './OnlineSong.tsx';
import { SongRelease } from './OnlineSections.tsx';
import { SongAlbum } from './SongAlbum.tsx';
import { SongComment, SongListening } from './SongFacts.tsx';
import { SongFile } from './SongFile.tsx';
import { SongFrame, STAFF_SHOWN } from './SongFrame.tsx';
import { SONG_COVER, SongHeader } from './SongHeader.tsx';
import { SongLyrics } from './SongLyrics.tsx';
import { SongSpectrogram } from './SongSpectrogram.tsx';
import { SongFormat, SongSound } from './SongTechnical.tsx';
import { SongTags } from './SongTags.tsx';
import { SongVersions } from './SongVersions.tsx';
import { openOnlineSong } from './onlineSongSession.ts';
import { SongContext } from './songContext.ts';
import { openSong, type SongDeps, type SongSession } from './songSession.ts';

const NO_ONLINE = new Map<string, null>();

/** 一首曲目的页面。主体只由地点表写入；读不出时不画内容，后退照常可用 */
export function SongPage({ place }: PageProps) {
  const subject = place.subject ?? '';
  const song = useMemo(() => readSongSubject(subject), [subject]);
  if (!song) return null;
  return 'ref' in song ? (
    <OnlineSongPage key={subject} song={song} />
  ) : (
    <LocalSongPage key={subject} song={song} />
  );
}

function useSession<T extends { dispose(): void }>(
  open: (store: Store, deps: SongDeps) => T,
): T | null {
  const store = useStore();
  const deps = useContext(SongContext);
  const [session, setSession] = useState<T | null>(null);
  const [first] = useState(() => open);
  useEffect(() => {
    if (!deps) return;
    const next = first(store, deps);
    setSession(next);
    return () => next.dispose();
  }, [store, deps, first]);
  return session;
}

function OnlineSongPage({ song }: { readonly song: OnlineSongSubject }) {
  const session = useSession((store, deps) => openOnlineSong(store, song.ref, deps));
  return session && <OnlineSong song={song} session={session} />;
}

function LocalSongPage({ song }: { readonly song: LocalSongSubject }) {
  const session = useSession((store, deps) => openSong(store, song, deps));
  return session && <LocalSong song={song} session={session} />;
}

function LocalSong({
  song,
  session,
}: {
  readonly song: LocalSongSubject;
  readonly session: SongSession;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const store = useStore();
  const albumList = useService(albumListKey);
  const trackActions = useService(trackActionsKey);
  const playback = useService(playbackKey);
  const row = useAtomValueRawSync(session.track);
  const state = useAtomValueRawSync(session.info.state);
  const details = useAtomValueRawSync(session.details);
  const detailsAwaiting = useAtomValueRawSync(session.detailsAwaiting);
  const playingKey = useAtomValueRawSync(playingTrackKeyAtom);
  const cover = useQueueCover(song.handle, Math.ceil(SONG_COVER * window.devicePixelRatio)) ?? '';
  const [menuAt, setMenuAt] = useState<TablePoint | null>(null);

  // 标签刚改过时信息服务先读到，曲名与署名取它的
  const track = row && { ...row, ...infoIdentity(state), index: row.index };
  const tags = state.metadata.status === 'ready' ? infoTags(state.metadata.value.tags) : [];
  const title = track?.title || song.title;
  const names = track ? trackLinks(track, NO_ONLINE, null).artists : [];
  const signature = JSON.stringify(names.map((name) => name.text));
  const artists = useMemo<ArtistEntry[]>(
    () => names.map(({ text, ref }) => ({ key: text, name: text, to: ref })),
    // 署名没变时保持同一个数组，艺人行不重新量宽
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );
  const lead = artists[0]?.name ?? '';
  const photo = useAlbumArtistPhoto(lead, track?.handle);
  const openMenu = (target: LibraryTrack, at: TablePoint) => {
    void albumList.menu.prepare([target]);
    setMenuAt(at);
  };
  const playing = track !== null && trackKeyOf(track) === playingKey;
  const playFrom = async (target: LibraryTrack, seconds: number) => {
    if (trackKeyOf(target) === playingKey) return playback.seek(seconds);
    if (await trackActions.playPaths([trackPathOf(target)], 0, LIBRARY_SOURCE))
      seekWhenReady(store, playbackAtom, fb, trackKeyOf(target), seconds);
  };
  const common = { state, t, locale };
  const about = details?.about ?? null;
  const savedStaff = details?.facts?.staff ?? [];
  const rawLocale = about?.locale ?? findInfoTag(tags, ['LANGUAGE'])[0] ?? null;
  const language =
    rawLocale === 'zxx'
      ? t('song.instrumental')
      : (languageName(rawLocale?.split('-')[0], locale) ?? about?.language ?? rawLocale);
  const hasAdm =
    about?.editions?.includes('Apple Digital Master') ||
    findInfoTag(tags, ['APPLE_DIGITAL_MASTER'])[0] === '1';
  const release = {
    label: findInfoTag(tags, ['LABEL'])[0] ?? about?.release?.label ?? null,
    isrc: findInfoTag(tags, ['ISRC'])[0] ?? about?.release?.isrc ?? null,
    upc: findInfoTag(tags, ['UPC'])[0] ?? about?.release?.upc ?? null,
    copyright: findInfoTag(tags, ['COPYRIGHT'])[0] ?? about?.release?.copyright ?? null,
  };
  const hasRelease = Object.values(release).some(Boolean);
  return (
    <SongFrame
      title={title}
      cover={cover}
      session={{ ...session, online: false }}
      header={(narrow) => (
        <SongHeader
          title={title}
          cover={cover}
          motion={<AnimatedCoverImage track={track} layout="fill" fit="cover" />}
          narrow={narrow}
          artists={artists}
          renderAvatar={(artist) => (
            <ArtistAvatar src={artist.key === artists[0]?.key ? photo : null} />
          )}
          chips={[
            {
              text: track?.genre ?? '',
              icon: <Guitar16Regular />,
              to: (track && albumGenreLink(track)?.ref) ?? null,
            },
            { text: track?.date ?? '', icon: <CalendarLtr16Regular /> },
            {
              text: language ?? '',
              icon: rawLocale === 'zxx' ? <MicOff16Regular /> : <LocalLanguage16Regular />,
            },
            ...(hasAdm
              ? [
                  {
                    text: 'Apple Digital Master',
                    mark: (
                      <EditionMark platform="am" name="Apple Digital Master">
                        Apple Digital Master
                      </EditionMark>
                    ),
                  },
                ]
              : []),
          ]}
          playing={playing}
          usable={track !== null}
          onPlay={() =>
            track && void trackActions.playPaths([trackPathOf(track)], 0, LIBRARY_SOURCE)
          }
          onMenu={(at) => track && openMenu(track, at)}
        />
      )}
      overlay={<TrackMenu at={menuAt} onClose={() => setMenuAt(null)} />}
      main={
        track && (
          <>
            <SongLyrics lyrics={session.lyrics} />
            <InfoStaff
              // 有随下载保存的分组制作名单时优先展示，否则取本地标签里的名单
              people={
                savedStaff.length > 0
                  ? savedStaff
                  : trackStaff(tags, track.artists, t).map((person) =>
                      photo && samePerson(person.name, lead)
                        ? { ...person, avatar: photo }
                        : person,
                    )
              }
              online={savedStaff.length > 0}
              grouped={savedStaff.length > 0}
              shown={STAFF_SHOWN}
            />
            <SongListening {...common} track={track} />
            <SongComment tags={tags} />
            <SongVersions
              track={track}
              versions={session.versions}
              onPlayFrom={(target, seconds) => void playFrom(target, seconds)}
              onMenu={openMenu}
            />
            <SongTags {...common} service={session.info} tags={tags} track={track} />
          </>
        )
      }
      side={
        track && (
          <>
            <SongSound
              {...common}
              session={session}
              tags={tags}
              bpm={about?.bpm ?? null}
              analysis={about?.analysis}
              awaiting={detailsAwaiting}
              duration={track.duration}
            >
              <SongSpectrogram
                key={JSON.stringify([
                  track.handle,
                  track.fileSize,
                  track.duration,
                  track.sampleRate,
                ])}
                modified={state.file.status === 'ready' ? state.file.value.modified : undefined}
                track={track}
                title={title}
                playing={playing}
                sound={session.sound}
                t={t}
                onPlayFrom={(seconds) => void playFrom(track, seconds)}
              />
            </SongSound>
            <SongFormat {...common} sound={session.sound} />
            <InfoVideo {...common} />
            <SongFile {...common} service={session.info} track={track} />
            {hasRelease && <SongRelease release={release} />}
            <SongAlbum track={track} onMenu={openMenu} />
          </>
        )
      }
    />
  );
}
