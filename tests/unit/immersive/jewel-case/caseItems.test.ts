import type { LocatedTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  browseOnPlay,
  caseItemsAtom,
  caseItemsPendingAtom,
} from '../../../../src/immersive/jewel-case/caseItems.ts';
import type { CoverflowItem } from '../../../../src/immersive/scene/coverflowItems.ts';
import { startOnlinePlayback } from '../../../../src/playback/onlinePlayback.ts';
import { startOnlineTracks } from '../../../../src/playback/onlineTracks.ts';
import { startPlaylists } from '../../../../src/playback/playlists.ts';
import { queueViewAtom, startQueueState } from '../../../../src/playback/queue/queueState.ts';
import { startQueueReview } from '../../../../src/playback/queue/review/queueReview.ts';
import { startUpNext } from '../../../../src/playback/queue/upNext.ts';
import { onlineAddress } from '../../../../src/server/onlineAddress.ts';
import { guidOf } from '../../../fixtures/fakePlaylists.ts';
import { numberParam } from '../../../fixtures/hostAnswers.ts';
import { playlistRow } from '../../../fixtures/libraryRows.ts';
import { startPlayingTrack } from '../../../fixtures/playingTrack.ts';
import { installFakeQueue, queueTracks } from '../../../fixtures/fakeQueue.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

describe('caseItemsAtom', () => {
  // 宿主对在线曲目只提供音频流内嵌的标签，直接使用会使书脊与封底印刷其他曲目的信息
  it('在线曲目换成展示信息，还没取到时留空', async () => {
    const host = installFakeHost();
    const [a] = queueTracks('a');
    if (!a) throw new Error('缺曲目');
    const online = makeTrack({
      path: 'http://127.0.0.1:51234/music/stream/wy/64317.mp3?q=320k',
      title: '流里的曲名',
      album: '流里的专辑',
      albumArtist: '别人',
    });
    installFakeQueue(host, [a, online]);
    const store = createStore();
    const tracks = startOnlineTracks(store, { tracks: async () => [] });
    const service = startQueueState(store, host.fb);
    await service.ready;
    const shown = () =>
      store.get(caseItemsAtom).find((item) => item.track?.path === online.path)?.track;
    expect(shown()).toMatchObject({ title: '', album: '', albumArtist: '' });
    tracks.remember([
      {
        ref: { platform: 'wy', id: '64317' },
        title: '因为爱情',
        subtitle: null,
        artists: [{ ref: null, name: '陈奕迅' }],
        album: { ref: null, title: 'Stranger Under My Skin' },
        durationMs: 218277,
        artwork: null,
        qualities: ['320k'],
        access: null,
      },
    ]);
    expect(shown()).toMatchObject({
      title: '因为爱情',
      album: 'Stranger Under My Skin',
      albumArtist: '',
    });
    service.dispose();
    tracks.dispose();
  });
});

// fb2k 认的是地址：换音质要先把新地址插到队首再起播，之后也不报它在来源列表里的位置
describe('正在播放的在线曲目换音质', () => {
  const online = (id: string, quality: '320k' | 'flac' = '320k') => {
    const path = onlineAddress(2, { platform: 'wy', id }, quality);
    if (!path) throw new Error('ID 放不进地址');
    return makeTrack({ path, handle: path });
  };

  it.each(['default', 'random'])('顺序为 %s 时，盒子始终是原来那几只', async (order) => {
    const { host, store, playback, play } = await startPlayingTrack();
    const list = playlistRow(0, '来源', { trackCount: 3 });
    const rows = ['1', '2', '3'].map((id) => online(id));
    host.answer('playlist.getAll', { success: true, count: 1, playlists: [list] });
    host.answer('playlist.getTracks', (params) => {
      const start = numberParam(params, 'start') ?? 0;
      const tracks = rows
        .slice(start, start + (numberParam(params, 'count') ?? 0))
        .map((track, at) => ({ ...track, index: start + at }));
      return { success: true, playlist: 0, start, count: tracks.length, total: 3, tracks };
    });
    host.answer('config.getPlaybackFollowCursor', { success: true, enabled: false, value: false });
    const fresh = online('2', 'flac');
    installFakeQueue(host, [], [fresh]);
    const playlists = startPlaylists(store, host.fb);
    const queue = startQueueState(store, host.fb);
    const review = startQueueReview(store, host.fb);
    const upNext = startUpNext(
      store,
      { order: atom(order), stopped: atom(false), queue: queueViewAtom, playlists },
      host.fb,
    );
    const service = startOnlinePlayback(store, atom(2), playback, host.fb);
    onTestFinished(() => {
      for (const one of [service, upNext, review, queue, playlists, playback]) one.dispose();
    });
    await Promise.all([queue.ready, review.ready, upNext.ready, service.addressed]);
    for (const index of [0, 1]) {
      const located: LocatedTrack = {
        ...rows[index]!,
        playlist: 0,
        playlistGuid: guidOf(0),
        index,
      };
      play(located);
    }
    host.answer('playback.getCurrentTrack', { success: true, found: true, track: rows[1]! });
    host.answer('playback.getPosition', {
      success: true,
      position: 30,
      duration: 200,
      subsong: 0,
      path: rows[1]!.path,
      hostTime: 0,
    });
    const keys = () => store.get(caseItemsAtom).map((item) => item.key);
    const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
    await settled();
    await upNext.readEarlier(0, 0);
    const before = keys();
    expect(before).toHaveLength(order === 'default' ? 3 : 2);

    const seen = new Set<string>();
    const watch = () => {
      if (!store.get(caseItemsPendingAtom)) seen.add(keys().join('\n'));
    };
    const offs = [
      store.sub(caseItemsAtom, watch),
      store.sub(caseItemsPendingAtom, watch),
      host.fb.on('playback:trackChanged', () =>
        queueMicrotask(() =>
          host.emit('playback:stateChanged', {
            state: 'playing',
            position: 0,
            duration: 200,
            hostTime: 0,
            canSeek: true,
          }),
        ),
      ),
    ];
    onTestFinished(() => offs.forEach((off) => off()));
    expect(await service.switchQuality('flac')).toBe(true);
    await settled();
    await upNext.readEarlier(0, 0);
    expect(store.get(caseItemsAtom).find((item) => item.kind === 'current')?.track?.path).toBe(
      fresh.path,
    );
    expect(keys()).toEqual(before);
    expect([...seen]).toEqual([before.join('\n')]);
  });
});

describe('browseOnPlay', () => {
  // 在线曲目打开较慢，若开始播放时立即恢复跟随，整串盒子会先滚动回原来的曲目，打开后再滚动到新曲目
  it('起播别的那首时停在它上面，重播正在播放的那首时回到跟随', () => {
    const [a, b] = queueTracks('a', 'b');
    if (!a || !b) throw new Error('缺曲目');
    const items: CoverflowItem[] = [
      { key: 'now', kind: 'current', track: a },
      { key: 'queued:b#0', kind: 'queued', track: b, entry: 'b#0' },
    ];
    expect(browseOnPlay(items, 'queued:b#0')).toBe('queued:b#0');
    expect(browseOnPlay(items, 'now')).toBeNull();
  });
});
