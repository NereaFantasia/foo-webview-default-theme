import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import {
  createOnlinePlay,
  ONLINE_PLAY_LIMIT,
  onlineListSource,
  onlineSearchSource,
} from '../../../../../src/library/search/online/onlinePlay.ts';
import type { MusicStatusRead } from '../../../../../src/playback/musicStatus.ts';
import type { MusicQuality } from '../../../../../src/server/musicObjects.ts';
import type { TrackActionsService } from '../../../../../src/track/trackActions.ts';
import { musicStatusSources, musicTrack } from '../../../../fixtures/music.ts';

function setup(port: number | null = 51234, failed = false) {
  const store = createStore();
  const playAddresses = vi.fn<TrackActionsService['playAddresses']>(async () => true);
  const playAround = vi.fn<TrackActionsService['playAround']>(async () => true);
  const queuePaths = vi.fn<TrackActionsService['queuePaths']>(async () => true);
  const remember = vi.fn();
  const play = createOnlinePlay(store, {
    port: atom(port),
    failed: atom(failed),
    quality: atom<MusicQuality>('flac'),
    actions: { playAddresses, playAround, queuePaths },
    tracks: { remember },
  });
  return { play, playAddresses, playAround, queuePaths, remember };
}

const address = (id: string) => `http://127.0.0.1:51234/music/stream/wy/${id}.flac?q=flac`;

describe('在线曲目起播与入队', () => {
  it('只有支持混音的 Apple 歌曲带上入队时的选择，默认音质作为回退档位', () => {
    const store = createStore();
    const [am] = musicStatusSources(['am']);
    const status = (enabled: boolean, gain = false): MusicStatusRead => ({
      status: 'ready',
      music: {
        platforms: ['am'],
        ...(gain && { appleLoudness: true }),
        sources: [
          {
            ...am,
            module: 'apple',
            capabilities: {
              ...am.capabilities,
              audioExtension: 'm4a',
              ...(enabled ? { mixes: ['binaural', 'downmix'] as const } : {}),
            },
          },
        ],
        ncm: 'missing',
        lx: 'unconfigured',
        lxServer: null,
        lxHosted: false,
        unblock: false,
      },
    });
    const state = atom(status(true));
    const loudness = atom(false);
    const mix = atom<'stereo' | 'binaural' | 'downmix'>('binaural');
    const play = createOnlinePlay(store, {
      port: atom(51234),
      failed: atom(false),
      quality: atom<MusicQuality>('flac24bit'),
      mix,
      loudness,
      status: { state },
      actions: {
        playAddresses: async () => true,
        playAround: async () => true,
        queuePaths: async () => true,
      },
      tracks: { remember: vi.fn() },
    });
    const song = { ref: { platform: 'am', id: '123' } } as const;
    const plain = 'http://127.0.0.1:51234/music/stream/am/123.m4a?q=flac24bit';
    expect(play.path(song)).toBe(plain + '&mix=binaural');
    expect(play.path({ ref: { platform: 'am', id: 'mv_123' } })).toBe(
      plain.replace('/123.', '/mv_123.'),
    );
    store.set(mix, 'downmix');
    expect(play.path(song)).toBe(plain + '&mix=downmix');
    store.set(state, status(false));
    expect(play.path(song)).toBe(plain);
    store.set(mix, 'stereo');
    expect(play.path(song)).toBe(plain);
    store.set(loudness, true);
    expect(play.path(song)).toBe(plain);
    store.set(state, status(true, true));
    expect(play.path(song)).toBe(plain + '&rg=1');
    store.set(mix, 'binaural');
    expect(play.path(song)).toBe(plain + '&mix=binaural&rg=1');
    expect(play.path({ ref: { platform: 'am', id: 'mv_8' } })).not.toContain('rg=');
    store.set(loudness, false);
    expect(play.path(song)).toBe(plain + '&mix=binaural');
  });

  it('接上起播前的核对后，从核对给出的位置起播；核对没放行时不碰播放列表', async () => {
    const actions = {
      playAddresses: vi.fn<TrackActionsService['playAddresses']>(async () => true),
      playAround: vi.fn<TrackActionsService['playAround']>(async () => true),
      queuePaths: vi.fn<TrackActionsService['queuePaths']>(async () => true),
    };
    let allowed: number | null = 1;
    const play = createOnlinePlay(createStore(), {
      port: atom<number | null>(51234),
      failed: atom(false),
      quality: atom<MusicQuality>('flac'),
      actions,
      tracks: { remember: vi.fn() },
      launch: async (_store, _paths, _index, run) => (allowed === null ? true : run(allowed)),
    });
    const tracks = [musicTrack('1'), musicTrack('2')];
    const source = onlineSearchSource('Nujabes');
    const paths = [address('1'), address('2')];
    await play.play(tracks, 0, source);
    expect(actions.playAddresses).toHaveBeenCalledExactlyOnceWith(paths, 1, source);
    allowed = null;
    expect(await play.play(tracks, 0, source)).toBe(true);
    expect(await play.playAround(tracks, 0, source)).toBe(true);
    expect(actions.playAddresses).toHaveBeenCalledTimes(1);
    expect(actions.playAround).not.toHaveBeenCalled();
  });

  it('平台在能力里声明了音频扩展名时，占位地址用它', async () => {
    const store = createStore();
    const playAddresses = vi.fn<TrackActionsService['playAddresses']>(async () => true);
    const [wy, other] = musicStatusSources(['wy', 'bl']);
    const bl = {
      ...other,
      module: 'bilibili',
      capabilities: { ...other.capabilities, audioExtension: 'm4a' as const },
    };
    const state = atom<MusicStatusRead>({
      status: 'ready',
      music: {
        platforms: ['wy', 'bl'],
        sources: [wy, bl],
        ncm: 'installed',
        lx: 'unconfigured',
        lxServer: null,
        lxHosted: false,
        unblock: false,
      },
    });
    const play = createOnlinePlay(store, {
      port: atom<number | null>(51234),
      failed: atom(false),
      quality: atom<MusicQuality>('flac'),
      actions: {
        playAddresses,
        playAround: vi.fn(async () => true),
        queuePaths: vi.fn(async () => true),
      },
      tracks: { remember: vi.fn() },
      status: { state },
    });
    const tracks = [
      musicTrack('1'),
      musicTrack('BV1x_2', { ref: { platform: 'bl', id: 'BV1x_2' } }),
    ];
    await play.play(tracks, 0, onlineSearchSource('Nujabes'));
    expect(playAddresses.mock.calls[0]?.[0]).toEqual([
      address('1'),
      'http://127.0.0.1:51234/music/stream/bl/BV1x_2.m4a?q=flac',
    ]);
  });

  it('已加载的结果换进专用列表，从所点那首起播，来源记查询词，并预记展示信息', async () => {
    const { play, playAddresses, remember } = setup();
    const tracks = ['1', '2', '3'].map((id) => musicTrack(id));
    await expect(play.play(tracks, 1, onlineSearchSource('Nujabes'))).resolves.toBe(true);
    expect(playAddresses).toHaveBeenCalledWith([address('1'), address('2'), address('3')], 1, {
      kind: 'online',
      subject: 'Nujabes',
      name: 'Nujabes',
    });
    expect(remember).toHaveBeenCalledWith(tracks);
  });

  it('接着放正在播的那首时同样换成地址、对齐序号并预记展示信息', async () => {
    const { play, playAround, playAddresses, remember } = setup();
    const tracks = [musicTrack('a/b'), musicTrack('2'), musicTrack('3')];
    const source = onlineListSource({
      kind: 'playlist',
      ref: { platform: 'wy', id: '9' },
      title: '合集',
    });
    await expect(play.playAround(tracks, 2, source)).resolves.toBe(true);
    expect(playAround).toHaveBeenCalledWith([address('2'), address('3')], 1, source);
    expect(playAddresses).not.toHaveBeenCalled();
    expect(remember).toHaveBeenCalledWith(tracks.slice(1));
  });

  it('ID 放不进地址的曲目跳过，序号随之对齐；所点那首放不进时不起播', async () => {
    const { play, playAddresses } = setup();
    const tracks = [musicTrack('a/b'), musicTrack('2'), musicTrack('3')];
    await play.play(tracks, 2, onlineSearchSource('q'));
    expect(playAddresses).toHaveBeenCalledWith([address('2'), address('3')], 1, expect.anything());
    await expect(play.play(tracks, 0, onlineSearchSource('q'))).resolves.toBe(false);
    expect(playAddresses).toHaveBeenCalledTimes(1);
  });

  it('超过上限时只带含所点那首的一段', async () => {
    const { play, playAddresses } = setup();
    const tracks = Array.from({ length: ONLINE_PLAY_LIMIT + 10 }, (_, index) =>
      musicTrack(String(index)),
    );
    await play.play(tracks, ONLINE_PLAY_LIMIT + 5, onlineSearchSource('q'));
    const [paths, index] = playAddresses.mock.calls[0] ?? [];
    expect(paths).toHaveLength(ONLINE_PLAY_LIMIT);
    expect(paths?.[index ?? -1]).toBe(address(String(ONLINE_PLAY_LIMIT + 5)));
  });

  it('从在线列表起播时来源写列表种类与名字，主体是列表地点的主体', async () => {
    const { play, playAddresses } = setup();
    const list = {
      kind: 'artist',
      ref: { platform: 'wy', id: '162138' },
      title: 'Nujabes',
    } as const;
    await play.play([musicTrack('1')], 0, onlineListSource(list));
    expect(playAddresses.mock.calls[0]?.[2]).toEqual({
      kind: 'onlineArtist',
      subject: JSON.stringify(['wy', 'artist', '162138', 'Nujabes']),
      name: 'Nujabes',
    });
  });

  it('后端没连上或已判停（端口还留着）时不起播也不入队', async () => {
    for (const env of [setup(null), setup(51234, true)]) {
      await expect(env.play.play([musicTrack('1')], 0, onlineSearchSource('q'))).resolves.toBe(
        false,
      );
      await expect(env.play.queue([musicTrack('1')], true)).resolves.toBe(false);
      expect(env.playAddresses).not.toHaveBeenCalled();
      expect(env.queuePaths).not.toHaveBeenCalled();
    }
  });

  it('入队按所给顺序，插到队首或接在队尾', async () => {
    const { play, queuePaths } = setup();
    await play.queue([musicTrack('1'), musicTrack('2')], true);
    await play.queue([musicTrack('3')], false);
    expect(queuePaths.mock.calls).toEqual([
      [[address('1'), address('2')], true],
      [[address('3')], false],
    ]);
  });

  it('拖起的曲目答占位地址，并记下展示信息；一首都没有地址或后端没连上时答 null', () => {
    const { play, remember } = setup();
    const track = musicTrack('1');
    expect(play.paths([track, musicTrack('含 空格')])).toEqual([address('1')]);
    expect(remember).toHaveBeenCalledWith([track]);
    expect(play.paths([musicTrack('含 空格')])).toBeNull();
    expect(setup(null).play.paths([track])).toBeNull();
  });
});
