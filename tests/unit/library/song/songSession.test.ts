import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { openSong, type SongDeps } from '../../../../src/library/song/songSession.ts';
import { readMusicAbout, type SavedTrackDetails } from '../../../../src/server/musicFacts.ts';
import { infoIdentity } from '../../../../src/track/info/trackInfoModel.ts';
import { NO_SOUND } from '../../../../src/track/info/trackSound.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { answerTrackInfo } from '../../../fixtures/trackInfoAnswers.ts';
import { installFakeHost, type UnitHost } from '../../../fixtures/unitHost.ts';

const ROW: LibraryTrack = {
  ...makeTrack({ title: 'Feather', artists: ['Nujabes'], path: 'file://E:/Music/f.flac' }),
  index: 0,
};

function start(
  handle: string,
  prepare: (host: UnitHost) => void,
  online: Partial<SongDeps['online']> = {},
) {
  const host = installFakeHost();
  answerTrackInfo(host);
  host.answer('library.getTracks', { success: true, tracks: [ROW], missing: [] });
  host.answer('library.query', { success: true, total: 0, tracks: [] });
  prepare(host);
  const store = createStore();
  const released: string[] = [];
  const session = openSong(
    store,
    { handle, title: '进来时的曲名' },
    {
      active: atom(true),
      sound: () => ({ sound: atom(NO_SOUND), dispose: () => released.push('sound') }),
      readings: () => Promise.resolve(null),
      spectrogram: () => Promise.resolve(false),
      lyrics: () => ({
        state: atom({ status: 'missing' as const, key: '', reason: 'local' as const }),
        dispose: () => released.push('lyrics'),
      }),
      online: {
        facts: () => Promise.resolve(null),
        about: () => Promise.resolve(null),
        videoFormat: () => Promise.resolve(null),
        plays: () => Promise.resolve(0),
        want: () => {},
        offline: atom(false),
        address: () => atom(null),
        ...online,
      },
    },
    host.fb,
  );
  onTestFinished(() => session.dispose());
  return { host, store, session, released };
}

describe('单曲页的数据', () => {
  test('媒体库里的曲目按句柄取回，文件信息一并读', async () => {
    const { store, session } = start(ROW.handle, () => {});
    expect(store.get(session.settled)).toBe(false);
    await flush();
    expect(store.get(session.phase)).toBe('ready');
    expect(store.get(session.settled)).toBe(true);
    expect(store.get(session.track)).toEqual(ROW);
    expect(store.get(session.info.state)).toMatchObject({
      file: { status: 'ready' },
      metadata: { status: 'ready' },
    });
  });

  test('不在媒体库里的分轨照样能看，曲名与署名取自标签', async () => {
    const { store, session, host } = start('E:/album.flac|subsong:2', (host) =>
      host.answer('library.getTracks', { success: true, tracks: [], missing: ['x'] }),
    );
    await flush();
    expect(store.get(session.phase)).toBe('ready');
    expect(store.get(session.track)).toMatchObject({
      path: 'file://E:/album.flac',
      absolutePath: 'E:/album.flac',
      subsong: 2,
    });
    expect(infoIdentity(store.get(session.info.state))).toMatchObject({ title: 'Feather' });
    expect(host.callsTo('file.getInfo').at(-1)).toEqual({ path: 'E:/album.flac' });
  });

  test('文件读不到时写明；之后标签变更事件带到它时重新取', async () => {
    const { store, session, host } = start('E:/gone.flac', (host) => {
      host.answer('library.getTracks', { success: true, tracks: [], missing: ['E:/gone.flac'] });
      host.answer('metadata.read', hostFailure('FILE_NOT_FOUND'));
    });
    await flush();
    expect(store.get(session.phase)).toBe('missing');
    host.answer('library.getTracks', { success: true, tracks: [ROW], missing: [] });
    host.emit('metadb:changed', {
      tracks: [],
      count: 1,
      handles: ['E:/gone.flac'],
      truncated: false,
      fromHook: false,
      timestamp: 0,
    });
    await flush();
    expect(store.get(session.phase)).toBe('ready');
  });

  test('释放后晚到的应答不落地，声音与取词一并停下', async () => {
    const { store, session, host, released } = start(ROW.handle, () => {});
    const held = host.hold('library.getTracks');
    await flush();
    session.dispose();
    held.respond(0);
    await flush();
    expect(store.get(session.track)).toBeNull();
    expect(released).toEqual(['sound', 'lyrics']);
    expect(host.listenerCount('metadb:changed')).toBe(0);
  });

  test('带 ONLINE_SOURCE 的本地曲目优先读已保存的附带资料；未存过时在线补取并落盘', async () => {
    const saved: SavedTrackDetails = {
      about: readMusicAbout({ bpm: 147, locale: 'en', editions: ['Apple Digital Master'] }),
      facts: { staff: [{ ref: null, name: 'Don Henley', roles: ['主唱'], group: '演唱' }] },
    };
    const withSource = (host: UnitHost) =>
      host.answer('metadata.read', {
        success: true,
        path: ROW.handle,
        tags: { title: 'Hotel California', online_source: 'am:635770202' },
        info: { duration: 391, bitrate: 5230, sampleRate: 192000, channels: 2, codec: 'ALAC' },
      });

    const onlineAbout = vi.fn(async () => saved.about);
    const cached = start(ROW.handle, withSource, {
      savedDetails: async () => saved,
      about: onlineAbout,
    });
    await flush();
    expect(cached.store.get(cached.session.details)).toEqual(saved);
    expect(cached.store.get(cached.session.detailsAwaiting)).toBe(false);
    expect(onlineAbout).not.toHaveBeenCalled();

    const saveDetails = vi.fn(async () => {});
    const fetched = start(ROW.handle, withSource, {
      savedDetails: async () => null,
      about: async () => saved.about,
      facts: async () => saved.facts,
      saveDetails,
    });
    await flush();
    expect(fetched.store.get(fetched.session.details)).toEqual(saved);
    expect(saveDetails).toHaveBeenCalledWith({ platform: 'am', id: '635770202' }, saved);
  });
});
