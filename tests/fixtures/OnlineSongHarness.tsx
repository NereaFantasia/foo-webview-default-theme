import { atom } from 'jotai/vanilla';
import { useMemo } from 'react';
import { SongContext } from '../../src/library/song/songContext.ts';
import { SongPage } from '../../src/library/song/SongPage.tsx';
import type { SongDeps } from '../../src/library/song/songSession.ts';
import { parseLyricsText } from '../../src/lyrics/lyricsText.ts';
import type { Place } from '../../src/nav/places.ts';
import type { MusicClient } from '../../src/playback/musicClient.ts';
import { onlineAddress } from '../../src/server/onlineAddress.ts';
import { NO_SOUND } from '../../src/track/info/trackSound.ts';

/** 试验页里的单曲页：没有声音数据，歌词是固定的两句，曲目信息已在展示信息表里 */
export function OnlineSongHarness({
  place,
  client,
}: {
  readonly place: Place;
  readonly client: MusicClient;
}) {
  const deps = useMemo<SongDeps>(() => {
    const content = parseLyricsText('第一句\n第二句');
    if (!content) throw new Error('歌词读不出');
    return {
      active: atom(true),
      sound: () => ({ sound: atom(NO_SOUND), dispose() {} }),
      readings: () => Promise.resolve(null),
      spectrogram: () => Promise.resolve(false),
      lyrics: () => ({
        state: atom({
          status: 'ready' as const,
          key: 'song',
          content,
          source: 'embedded' as const,
        }),
        dispose() {},
      }),
      online: {
        facts: (ref) => client.facts(ref),
        about: (ref) => client.about(ref),
        videoFormat: (ref) => client.videoFormat(ref),
        plays: () => Promise.resolve(47),
        want() {},
        offline: atom(false),
        address: (ref) => atom(onlineAddress(51234, ref, '320k')),
      },
    };
  }, [client]);
  return (
    <SongContext value={deps}>
      <SongPage key={place.subject} place={place} />
    </SongContext>
  );
}
