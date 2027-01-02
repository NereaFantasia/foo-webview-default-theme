import type { LocatedTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { entries, resetEventLog } from '../../../src/diagnostics/eventLog.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../../src/host/hostPlaylists.ts';
import { playbackOrderAtom, startPlayback } from '../../../src/playback/playback.ts';
import { startPlaylists } from '../../../src/playback/playlists.ts';
import { playbackFollowsCursorAtom, startUpNext } from '../../../src/playback/queue/upNext.ts';
import { queueViewAtom } from '../../../src/playback/queue/queueState.ts';
import { startSequenceExitLog } from '../../../src/playback/sequenceExit.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { guidOf, makePlaylist } from '../../fixtures/fakePlaylists.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const LOCAL = 0;
const SEQUENCE = 1;
const ONLINE = onlineAddress(4000, { platform: 'wy', id: '8' }, '320k') ?? '';
const FILE = 'file://E:/Music/a.flac';

const at = (path: string, list: number | null): LocatedTrack => ({
  ...makeTrack({ path }),
  ...(list === null ? {} : { playlist: list, playlistGuid: guidOf(list), index: 0 }),
});

/** `follow` 是「播放跟随光标」；`removed` 时专用列表已经不在 */
async function setup({ follow = false, removed = false } = {}) {
  resetEventLog();
  const host = installFakeHost();
  const playlists = [
    makePlaylist(LOCAL, '本地歌单', { isActive: true }),
    ...(removed ? [] : [makePlaylist(SEQUENCE, LIBRARY_VIEW_PLAYLIST)]),
  ];
  host.answer('playlist.getAll', { success: true, playlists, count: playlists.length });
  host.answer('config.getPlaybackFollowCursor', { success: true, enabled: follow, value: follow });
  const store = createStore();
  const playback = startPlayback(store, host.fb);
  const lists = startPlaylists(store, host.fb);
  const upNext = startUpNext(
    store,
    { order: playbackOrderAtom, stopped: atom(false), queue: queueViewAtom, playlists: lists },
    host.fb,
  );
  const exit = startSequenceExitLog(store, host.fb);
  onTestFinished(() => {
    for (const service of [exit, upNext, lists, playback]) service.dispose();
  });
  await lists.ready;
  await vi.waitFor(() => {
    expect(store.get(playbackFollowsCursorAtom)).toBe(follow);
    expect(store.get(playbackOrderAtom)).not.toBeNull();
  });
  const press = () => host.emit('playback:starting', { command: 'next', paused: false });
  const arrive = (path: string, list: number | null) =>
    host.emit('playback:trackChanged', at(path, list));
  const left = () => entries().filter((entry) => entry.event === 'sequence.left');
  return { host, press, arrive, left };
}

it('按下一首后从专用列表跳到本地歌单：记下命令、光标设置与播放顺序', async () => {
  const { press, arrive, left } = await setup({ follow: true });
  arrive(ONLINE, SEQUENCE);
  press();
  arrive(FILE, LOCAL);
  expect(left()).toMatchObject([
    {
      fields: {
        by: 'next',
        from: 'kept',
        to: 'playlist',
        queued: false,
        followCursor: true,
        order: 'default',
      },
    },
  ]);
});

it('专用列表已被删掉，或在线曲目没有列表位置时，各自写明', async () => {
  const gone = await setup({ removed: true });
  gone.arrive(ONLINE, SEQUENCE);
  gone.press();
  gone.arrive(FILE, LOCAL);
  expect(gone.left()).toMatchObject([{ fields: { from: 'removed', followCursor: false } }]);

  const loose = await setup();
  loose.arrive(ONLINE, null);
  loose.press();
  loose.arrive(FILE, LOCAL);
  expect(loose.left()).toMatchObject([{ fields: { from: 'none' } }]);
});

it('下一首来自插播队列：取走队首的通知早于或晚于换曲都认得出', async () => {
  const pressed = await setup();
  const version = { contentVersion: '1' };
  pressed.arrive(ONLINE, SEQUENCE);
  pressed.press();
  pressed.host.emit('playback:queueChanged', { origin: 'playback_advance', count: 0, ...version });
  pressed.arrive(FILE, null);
  expect(pressed.left()).toMatchObject([{ fields: { by: 'next', to: 'none', queued: true } }]);

  const ended = await setup();
  ended.host.emit('playback:queueChanged', { origin: 'user_added', count: 1, ...version });
  ended.arrive(ONLINE, SEQUENCE);
  ended.arrive(FILE, null);
  expect(ended.left()).toMatchObject([{ fields: { by: 'end', to: 'none', queued: true } }]);
});

it('正常换曲、主题起播本地曲目、用户在别的列表点选起播，都不记', async () => {
  const { host, press, arrive, left } = await setup();
  arrive(ONLINE, SEQUENCE);
  press();
  arrive(ONLINE, SEQUENCE);
  press();
  arrive(FILE, SEQUENCE);
  press();
  arrive(FILE, LOCAL);
  arrive(ONLINE, SEQUENCE);
  host.emit('playback:starting', { command: 'play', paused: false });
  arrive(FILE, LOCAL);
  expect(left()).toEqual([]);
});
