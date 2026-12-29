import { atom, createStore } from 'jotai/vanilla';
import { expect, onTestFinished, test, vi } from 'vitest';
import { openOnlineSong } from '../../../../src/library/song/onlineSongSession.ts';
import { startOnlineTracks } from '../../../../src/playback/onlineTracks.ts';
import type { MusicAbout } from '../../../../src/server/musicFacts.ts';
import type { MusicTrack } from '../../../../src/server/musicObjects.ts';
import { onlineAddress } from '../../../../src/server/onlineAddress.ts';
import { NO_SOUND } from '../../../../src/track/info/trackSound.ts';
import { musicTrack } from '../../../fixtures/music.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const REF = { platform: 'wy', id: '7' } as const;
const ABOUT: MusicAbout = {
  genres: ['民谣'],
  language: '国语',
  bpm: 81,
  tags: [],
  screen: [],
  awards: [],
  similar: [],
  playlists: [],
};

function start(answer: readonly MusicTrack[]) {
  const store = createStore();
  const host = installFakeHost();
  const port = atom<number | null>(null);
  const offline = atom(false);
  const client = {
    tracks: vi.fn(() => Promise.resolve([...answer])),
  };
  const tracks = startOnlineTracks(store, client, port);
  const about = vi.fn(() => Promise.resolve<MusicAbout | null>(ABOUT));
  const session = openOnlineSong(
    store,
    REF,
    {
      active: atom(true),
      sound: () => ({ sound: atom(NO_SOUND), dispose() {} }),
      readings: () => Promise.resolve(null),
      spectrogram: () => Promise.resolve(false),
      lyrics: () => ({
        state: atom({ status: 'missing' as const, key: '', reason: 'local' as const }),
        dispose() {},
      }),
      online: {
        facts: () => Promise.resolve({ likes: 3, comments: null, staff: null }),
        about,
        videoFormat: () => Promise.resolve(null),
        plays: () => Promise.resolve(2),
        want: (ref) => tracks.want([ref]),
        offline,
        address: (ref) =>
          atom((get) => {
            const at = get(port);
            return at === null ? null : onlineAddress(at, ref, '320k');
          }),
      },
    },
    host.fb,
  );
  onTestFinished(() => {
    session.dispose();
    tracks.dispose();
  });
  return { store, session, port, offline, about, host };
}

/** 信息服务选中一首后停一会儿才取在线资料 */
const settle = () => vi.advanceTimersByTimeAsync(400);

test('本地服务连上并取到曲目后才取资料；不向宿主读这首的文件', async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { store, session, port, about, host } = start([musicTrack('7', { title: 'Feather' })]);
  await settle();
  expect(store.get(session.phase)).toBe('loading');
  expect(about).not.toHaveBeenCalled();
  store.set(port, 1234);
  await settle();
  expect(store.get(session.phase)).toBe('ready');
  expect(store.get(session.item)).toMatchObject({ title: 'Feather' });
  expect(store.get(session.about)).toEqual({ status: 'ready', value: ABOUT });
  expect(store.get(session.info.state)).toMatchObject({
    track: { title: 'Feather', artist: 'Nujabes', duration: 240 },
    facts: { status: 'ready' },
    plays: { value: 2 },
  });
  expect(store.get(session.settled)).toBe(true);
  expect(host.callsTo('metadata.read')).toEqual([]);
});

test('平台上没有这一首写明；本地服务用不了时写明，恢复后照常取', async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const gone = start([]);
  gone.store.set(gone.port, 1234);
  await settle();
  expect(gone.store.get(gone.session.phase)).toBe('missing');

  const { store, session, port, offline } = start([musicTrack('7')]);
  store.set(offline, true);
  await settle();
  expect(store.get(session.phase)).toBe('offline');
  store.set(offline, false);
  store.set(port, 1234);
  await settle();
  expect(store.get(session.phase)).toBe('ready');
});

test('资料没取到时页面照常能看，端口变了再取一次', async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const { store, session, port, about } = start([musicTrack('7')]);
  about.mockRejectedValueOnce(new Error('限流'));
  store.set(port, 1234);
  await settle();
  expect(store.get(session.phase)).toBe('ready');
  expect(store.get(session.about)).toEqual({ status: 'failed' });
  expect(store.get(session.settled)).toBe(true);
  store.set(port, 1235);
  await settle();
  expect(store.get(session.about)).toMatchObject({ status: 'ready' });
});
