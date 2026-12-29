import type { LocatedTrack, Track } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import { exclusive } from '../../../src/playback/libraryView.ts';
import { trackKeyOf, type PlaybackState } from '../../../src/playback/playbackContract.ts';
import {
  playWhenResumed,
  RESUME_POINT_KEY,
  startResumePoint,
  type ResumePoint,
} from '../../../src/playback/resumePoint.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { numberParam } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const GUID = '{11111111-1111-1111-1111-111111111111}';
const LOCAL = ['a', 'b', 'c', 'd', 'e'].map((name) => `file://E:/Music/${name}.flac`);
const address = (port: number, id: string): string => {
  const path = onlineAddress(port, { platform: 'wy', id }, '320k');
  if (!path) throw new Error('占位地址放不下这个 ID');
  return path;
};
const keyOf = (path: string) => trackKeyOf({ path, subsong: 0 });

type State = Pick<PlaybackState, 'track' | 'state' | 'position' | 'canSeek'>;
const IDLE: State = { track: null, state: 'stopped', position: 0, canSeek: false };

afterEach(() => installPrefStorage(null));

/** `saved` 是上次写下的位置；`played` 是 foobar2000 这次启动之后播放过；`rows` 是那张列表此刻的内容 */
function setup(
  options: {
    saved?: ResumePoint | string;
    rows?: string[];
    hostState?: 'stopped' | 'playing';
    played?: boolean;
    queued?: number;
  } = {},
) {
  const { saved, rows = LOCAL, hostState = 'stopped', played = false, queued = 0 } = options;
  const stored = new Map<string, string>();
  if (saved)
    stored.set(RESUME_POINT_KEY, typeof saved === 'string' ? saved : JSON.stringify(saved));
  installPrefStorage({
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  });
  const list = rows;
  const host = installFakeHost();
  host.answer('playback.getState', {
    success: true,
    state: hostState,
    canSeek: false,
    canPause: false,
  });
  host.answer('playback.getCurrentTrack', { success: true, found: false });
  host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: false,
    playlist: null,
    playlistGuid: null,
    index: null,
  });
  host.answer('playlist.getPlaying', { success: true, found: played });
  host.answer('queue.getCount', { success: true, count: queued, hasItems: queued > 0 });
  host.answer('playlist.getTracks', (params) => {
    const start = numberParam(params, 'start') ?? 0;
    const tracks = list
      .slice(start, start + (numberParam(params, 'count') ?? 0))
      .map((path) => ({ path, subsong: 0 }));
    return { success: true, playlist: 0, start, count: tracks.length, total: list.length, tracks };
  });
  const store = createStore();
  const state = atom<State>(IDLE);
  let arrive = () => {};
  const addressed = new Promise<void>((resolve) => (arrive = resolve));
  const service = startResumePoint(store, { state, addressed }, host.fb);
  const point = () => {
    const raw = stored.get(RESUME_POINT_KEY);
    return raw === undefined ? null : (JSON.parse(raw) as unknown);
  };
  /** 宿主换到这一首：播放服务的状态先更新，随后是换曲事件；`row` 为 null 时不在列表里 */
  const reach = (path: string, row: number | null, patch: Partial<State> = {}) => {
    const track: Track = makeTrack({ path });
    store.set(state, { track, state: 'playing', position: 0, canSeek: true, ...patch });
    const located: LocatedTrack =
      row === null ? track : { ...track, playlist: 0, playlistGuid: GUID, index: row };
    host.emit('playback:trackChanged', located);
  };
  const sent = () =>
    host.calls
      .map((call) => call.method)
      .filter((method) =>
        ['playlist.playTrack', 'playback.pause', 'playback.setPosition'].includes(method),
      );
  return { host, store, state, service, point, reach, sent, rows: list, arrive: () => arrive() };
}

const at = (path: string, row: number, position: number): ResumePoint => ({
  guid: GUID,
  row,
  key: keyOf(path),
  position,
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('记下播放到哪里', () => {
  it('换曲时记下列表、行号与曲目；播放中进度每变 5 秒写一次，暂停时写下当时的进度', async () => {
    const { service, store, state, point, reach } = setup();
    await service.ready;
    reach(LOCAL[2]!, 2);
    expect(point()).toEqual(at(LOCAL[2]!, 2, 0));
    const go = (patch: Partial<State>) => store.set(state, { ...store.get(state), ...patch });
    go({ position: 4 });
    expect(point()).toEqual(at(LOCAL[2]!, 2, 0));
    go({ position: 5.5 });
    expect(point()).toEqual(at(LOCAL[2]!, 2, 5.5));
    go({ position: 7 });
    go({ state: 'paused' });
    expect(point()).toEqual(at(LOCAL[2]!, 2, 7));
  });

  it('用户停止后从头放；foobar2000 退出时的停止不改进度', async () => {
    for (const [reason, position] of [
      ['user', 0],
      ['shutting_down', 80],
    ] as const) {
      const { service, store, state, host, point, reach } = setup();
      await service.ready;
      reach(LOCAL[1]!, 1);
      store.set(state, { ...store.get(state), position: 80 });
      host.emit('playback:stopped', { reason });
      expect(point()).toEqual(at(LOCAL[1]!, 1, position));
    }
  });

  it('插播列表外的另一首时不改记录；换音质按路径重开同一首，仍记在原来那一行', async () => {
    const { service, store, state, point, reach } = setup();
    await service.ready;
    reach(address(2, '7'), 3);
    store.set(state, { ...store.get(state), position: 60 });
    reach('file://E:/Other/x.flac', null);
    store.set(state, { ...store.get(state), position: 30 });
    expect(point()).toEqual(at(address(2, '7'), 3, 60));
    reach(`${address(2, '7').split('?')[0]}?q=flac`, null, { position: 61 });
    store.set(state, { ...store.get(state), position: 90 });
    expect(point()).toEqual(at(address(2, '7'), 3, 90));
  });

  it('播放中重新载入页面：没有换曲事件也接着记', async () => {
    const { host, service, store, state, point } = setup({
      saved: at(LOCAL[1]!, 1, 40),
      hostState: 'playing',
      played: true,
    });
    const track = makeTrack({ path: LOCAL[1]! });
    host.answer('playback.getCurrentTrack', { success: true, found: true, track });
    host.answer('playback.getCurrentTrackIndex', {
      success: true,
      found: true,
      playlist: 0,
      playlistGuid: GUID,
      index: 1,
    });
    await service.ready;
    expect(point()).toEqual(at(LOCAL[1]!, 1, 40));
    store.set(state, { track, state: 'playing', position: 47, canSeek: true });
    expect(point()).toEqual(at(LOCAL[1]!, 1, 47));
  });
});

describe('重启后回到上次的曲目', () => {
  it('从那一行起播并立刻暂停，曲目打开后跳到原进度', async () => {
    const { host, service, reach, sent } = setup({ saved: at(LOCAL[3]!, 3, 83) });
    await service.ready;
    expect(host.callsTo('playlist.playTrack')).toEqual([{ playlistGuid: GUID, index: 3 }]);
    expect(sent()).toEqual(['playlist.playTrack', 'playback.pause']);
    reach(LOCAL[3]!, 3, { state: 'paused' });
    expect(host.callsTo('playback.setPosition')).toEqual([{ position: 83 }]);
  });

  it('记下之后列表改过：取离原来那一行最近的同一首；已不在列表里就不恢复', async () => {
    const [a, b, c, d, e] = LOCAL as [string, string, string, string, string];
    const moved = setup({ saved: at(d, 3, 10), rows: [d, a, b, c, e, d, d] });
    await moved.service.ready;
    expect(moved.host.callsTo('playlist.playTrack')).toMatchObject([{ index: 5 }]);
    const gone = setup({ saved: at(d, 3, 10), rows: [a, b, c, e] });
    await gone.service.ready;
    expect(gone.sent()).toEqual([]);
  });

  it('foobar2000 已在播放、停下之前播放过、插播队列里有曲目、记录损坏时不恢复', async () => {
    const saved = at(LOCAL[3]!, 3, 83);
    for (const options of [
      { saved, hostState: 'playing' as const },
      { saved, played: true },
      { saved, queued: 1 },
      { saved: '{"guid":1}' },
      { saved: '不是 JSON' },
    ]) {
      const { service, sent } = setup(options);
      await service.ready;
      expect(sent()).toEqual([]);
    }
  });

  it('foobar2000 自己恢复的那一首打不开、停下之后再恢复；停下之前打开过曲目就不恢复', async () => {
    const stopped = { success: true, state: 'stopped', canSeek: false, canPause: false } as const;
    const failed = setup({ saved: at(LOCAL[3]!, 3, 83), hostState: 'playing' });
    await failed.service.ready;
    expect(failed.sent()).toEqual([]);
    failed.host.answer('playback.getState', stopped);
    failed.host.emit('playback:stopped', { reason: 'eof' });
    await vi.waitFor(() => expect(failed.sent()).toEqual(['playlist.playTrack', 'playback.pause']));

    const played = setup({ saved: at(LOCAL[3]!, 3, 83), hostState: 'playing' });
    await played.service.ready;
    played.reach(LOCAL[0]!, 0);
    played.host.answer('playback.getState', stopped);
    played.host.emit('playback:stopped', { reason: 'user' });
    await flush();
    expect(played.sent()).toEqual([]);
  });

  it('专用列表正被别的操作占着时不恢复', async () => {
    const { store, service, sent, rows } = setup({ saved: at(LOCAL[3]!, 3, 83) });
    expect(rows).toHaveLength(5);
    let release = () => {};
    void exclusive(store, () => new Promise<void>((resolve) => (release = resolve)));
    await service.ready;
    release();
    expect(sent()).toEqual([]);
  });

  describe('上次是在线曲目', () => {
    const saved = at(address(2, '9'), 1, 50);

    it('等播放序列里的地址改到当前端口再起播；端口变了仍认得出这一首', async () => {
      const env = setup({ saved, rows: [address(2, '8'), address(2, '9')] });
      await flush();
      expect(env.sent()).toEqual([]);
      env.rows.splice(0, 2, address(3, '8'), address(3, '9'));
      env.arrive();
      await env.service.ready;
      expect(env.sent()).toEqual(['playlist.playTrack', 'playback.pause']);
      env.reach(address(3, '9'), 1, { state: 'paused' });
      expect(env.host.callsTo('playback.setPosition')).toEqual([{ position: 50 }]);
    });

    it('等的时候用户按了播放：恢复后直接放，不暂停', async () => {
      const env = setup({ saved, rows: [address(2, '8'), address(2, '9')] });
      await flush();
      expect(playWhenResumed(env.store)).toBe(true);
      env.arrive();
      await env.service.ready;
      expect(env.sent()).toEqual(['playlist.playTrack']);
      expect(playWhenResumed(env.store)).toBe(false);
    });

    it('等的时候用户起播了别的，或后端 15 秒还没起来：不恢复', async () => {
      const other = setup({ saved, rows: [address(2, '8'), address(2, '9')] });
      await flush();
      other.reach(LOCAL[0]!, 0);
      other.arrive();
      await other.service.ready;
      expect(other.sent()).toEqual([]);
      expect(other.point()).toEqual(at(LOCAL[0]!, 0, 0));

      vi.useFakeTimers();
      try {
        const late = setup({ saved, rows: [address(2, '8'), address(2, '9')] });
        await vi.advanceTimersByTimeAsync(15_000);
        await late.service.ready;
        late.arrive();
        expect(late.sent()).toEqual([]);
        expect(playWhenResumed(late.store)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
