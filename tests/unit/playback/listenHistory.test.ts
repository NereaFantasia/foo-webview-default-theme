import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import {
  setListenLocal,
  setListenOnline,
  startListenHistory,
} from '../../../src/playback/listenHistory.ts';
import { onlineSkipAtom, startOnlineFailures } from '../../../src/playback/onlineFailures.ts';
import { startPlayback } from '../../../src/playback/playback.ts';
import type { MusicStreamFailure } from '../../../src/server/musicProtocol.ts';
import { BackendRequestError } from '../../../src/server/backendConnection.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { playedRow, trackRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

function setup(port: number | null = 5000, stats: unknown = { count: 0, bytes: 0, saved: true }) {
  installPrefStorage(null);
  const host = installFakeHost();
  const store = createStore();
  const portAtom = atom<number | null>(port);
  const sent: unknown[] = [];
  const add = vi.fn(async (body: unknown) => {
    sent.push(body);
    return { success: true };
  });
  const request = vi.fn(async (path: string, body?: unknown) =>
    path === '/history/add' ? add(body) : path === '/history/stats' ? stats : { success: true },
  );
  const history = startListenHistory(store, { port: portAtom, request }, host.fb, () => 1234);
  onTestFinished(() => history.dispose());
  return { host, store, portAtom, add, sent, history };
}

const ONLINE_PATH = onlineAddress(5000, { platform: 'wy', id: '186016' }, '320k') ?? '';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('本机收听记录', () => {
  it('关掉在线歌曲的开关后不再记，本地歌曲不受影响', async () => {
    const { host, store, sent } = setup();
    setListenLocal(store, true);
    setListenOnline(store, false);
    host.emit('playback:itemPlayed', playedRow(trackRow('', 'Online', { path: ONLINE_PATH })));
    host.emit('playback:itemPlayed', playedRow(trackRow('Album', 'Song')));
    await flush();
    expect(sent).toMatchObject([{ track: { kind: 'local' } }]);
  });

  it('在线曲目计一次播放就记下身份；本地曲目要开了开关才记，电台流不记', async () => {
    const { host, store, sent } = setup();
    const local = trackRow('Album', 'Song', { artists: ['X', 'Y'], duration: 180 });
    host.emit('playback:itemPlayed', playedRow(trackRow('', 'Online', { path: ONLINE_PATH })));
    host.emit('playback:itemPlayed', playedRow(local));
    host.emit(
      'playback:itemPlayed',
      playedRow(trackRow('', 'Radio', { path: 'http://radio.example/live' })),
    );
    setListenLocal(store, true);
    host.emit('playback:itemPlayed', playedRow(local));
    await flush();
    expect(sent).toEqual([
      {
        at: 1234,
        track: { kind: 'online', ref: { platform: 'wy', id: '186016' } },
        title: '',
        artists: [],
        album: '',
        duration: 0,
        source: null,
      },
      {
        at: 1234,
        track: { kind: 'local', path: local.path, subsong: 0 },
        title: 'Song',
        artists: ['X', 'Y'],
        album: 'Album',
        duration: 180,
        source: null,
      },
    ]);
  });

  it('后端没连上时先留着，连上后按先后补写；记录无效的丢掉，写库失败的留到下次', async () => {
    const { host, store, portAtom, add, sent } = setup(null);
    const played = (id: string) =>
      host.emit(
        'playback:itemPlayed',
        playedRow(
          trackRow('', id, { path: onlineAddress(5000, { platform: 'wy', id }, '320k') ?? '' }),
        ),
      );
    const ids = () => sent.map((body) => JSON.stringify(body).match(/"id":"(\d+)"/)?.[1] ?? '');
    played('1');
    played('2');
    await flush();
    expect(add).not.toHaveBeenCalled();
    add.mockRejectedValueOnce(new BackendRequestError(400, { error: '收听记录无效' }));
    add.mockRejectedValueOnce(new BackendRequestError(500, { error: '收听记录写入失败' }));
    store.set(portAtom, 5000);
    await flush();
    expect(add).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual([]);
    played('3');
    await flush();
    expect(ids()).toEqual(['2', '3']);
  });

  it('连上本地服务后读一次占用：记录没有落盘时标出来', async () => {
    const saved = setup();
    await flush();
    expect(saved.store.get(saved.history.unsaved)).toBe(false);
    const memory = setup(null, { count: 3, bytes: 900, saved: false });
    expect(memory.store.get(memory.history.unsaved)).toBe(false);
    memory.store.set(memory.portAtom, 5000);
    await flush();
    expect(memory.store.get(memory.history.unsaved)).toBe(true);
    expect(await memory.history.usage()).toEqual({ count: 3, bytes: 900, saved: false });
  });

  it('占用的答复不是记录的形状时读占用失败，不改落盘的标记', async () => {
    const { store, history } = setup(5000, { success: true });
    await flush();
    await expect(history.usage()).rejects.toThrow();
    expect(store.get(history.unsaved)).toBe(false);
  });
});

async function playing() {
  installPrefStorage(null);
  const store = createStore();
  const host = installFakeHost();
  const playback = startPlayback(store, host.fb);
  const failed: MusicStreamFailure[] = [];
  let latest = Date.now();
  const port = atom<number | null>(50580);
  let wait: Promise<void> | undefined;
  let clearError = false;
  const failures = startOnlineFailures(
    store,
    {
      failures: async (after) => {
        if (store.get(port) === null) throw new Error('后端断开');
        await wait;
        return { latest, items: failed.filter((item) => item.seq > after), sources: [] };
      },
    },
    host.fb,
  );
  const saved: unknown[] = [];
  const history = startListenHistory(
    store,
    {
      port,
      async request(path, body) {
        if (path === '/history/add') saved.push(body);
        if (path === '/history/clear') {
          if (clearError) throw new Error('清空失败');
          saved.length = 0;
        }
        return { success: true };
      },
    },
    host.fb,
    Date.now,
    failures,
  );
  onTestFinished(() => {
    history.dispose();
    failures.dispose();
    playback.dispose();
  });
  await playback.ready;
  await flush();
  const track = (id: string) =>
    trackRow('', id, { path: onlineAddress(50580, { platform: 'am', id }, '320k') ?? '' });
  const fail = (id: string, at = Date.now()) => {
    latest = Math.max(at, Date.now(), latest) + 1;
    failed.push({ seq: latest, at, ref: { platform: 'am', id }, code: 'authentication' });
  };
  const count = (id: string) => host.emit('playback:itemPlayed', playedRow(track(id)));
  const open = (id: string, position: number) => {
    host.emit('playback:trackChanged', track(id));
    host.emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      duration: 180,
      hostTime: Date.now(),
      canSeek: true,
    });
    host.emit('playback:timeHighRes', { position: 0, hostTime: Date.now() });
    if (position) host.emit('playback:timeHighRes', { position, hostTime: Date.now() });
  };
  return {
    store,
    fail,
    count,
    saved,
    port,
    open,
    history,
    failClear() {
      clearError = true;
    },
    holdFailures() {
      let release!: () => void;
      wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

describe('连续失败期间的收听计数', () => {
  it('同一批 92 首打开失败不算收听，保留前后成功的曲目及其顺序', async () => {
    const { fail, count, saved } = await playing();
    count('11');
    await flush();
    const ids = Array.from({ length: 92 }, (_, i) => String(200 + i));
    for (const id of ids) fail(id);
    for (const id of ids) count(id);
    count('12');
    await vi.waitFor(() => expect(saved).toHaveLength(2));
    expect(saved).toMatchObject([
      { track: { ref: { id: '11' } } },
      { track: { ref: { id: '12' } } },
    ]);
  });

  it('刚被拒绝的播放不记入库，随后同一首实际播出可以正常计数', async () => {
    const { open, count, fail, saved } = await playing();
    fail('7');
    count('7');
    await flush();
    expect(saved).toEqual([]);
    open('7', 1);
    count('7');
    await vi.waitFor(() => expect(saved).toMatchObject([{ track: { ref: { id: '7' } } }]));
  });

  it('不凭事件密度删除记录，其他曲目的失败、过期失败和离线补报都保留', async () => {
    const { count, fail, saved, store, port } = await playing();
    fail('7', Date.now() - 31_000);
    fail('8');
    store.set(port, null);
    for (const id of ['1', '2', '3', '4', '7']) count(id);
    await flush();
    expect(saved).toHaveLength(0);
    store.set(port, 50580);
    await vi.waitFor(() => expect(saved).toHaveLength(5));
  });

  it('同一首重播失败不沿用上一次的进度', async () => {
    const { open, fail, count, saved } = await playing();
    open('7', 61);
    count('7');
    await flush();
    open('7', 0);
    fail('7');
    count('7');
    count('8');
    await vi.waitFor(() =>
      expect(saved).toMatchObject([
        { track: { ref: { id: '7' } } },
        { track: { ref: { id: '8' } } },
      ]),
    );
  });

  it('核对旧计数时同曲重试成功，只记成功的那次', async () => {
    const { holdFailures, open, fail, count, saved } = await playing();
    const release = holdFailures();
    fail('7');
    count('7');
    open('7', 61);
    count('7');
    count('8');
    release();
    await vi.waitFor(() =>
      expect(saved).toMatchObject([
        { track: { ref: { id: '7' } } },
        { track: { ref: { id: '8' } } },
      ]),
    );
  });

  it('失败稍晚于计数时仍能排除，核对期间不为其他入队失败提示跳过', async () => {
    const { count, fail, saved, store } = await playing();
    fail('8');
    count('7');
    await flush();
    fail('7', Date.now() + 1);
    count('9');
    await vi.waitFor(() => expect(saved).toMatchObject([{ track: { ref: { id: '9' } } }]));
    expect(store.get(onlineSkipAtom)).toBeNull();
  });

  it('只补报收听时不为后台入队失败提示跳过', async () => {
    const { count, fail, saved, store } = await playing();
    fail('8');
    count('7');
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(store.get(onlineSkipAtom)).toBeNull();
  });

  it('断线期间先收下计数，重连后按当时的失败核对再补写', async () => {
    const { count, fail, saved, store, port } = await playing();
    store.set(port, null);
    fail('7');
    count('7');
    count('8');
    await flush();
    store.set(port, 50580);
    await vi.waitFor(() => expect(saved).toMatchObject([{ track: { ref: { id: '8' } } }]));
  });

  it.each([true, false])(
    '清空成功才丢弃清空前尚在核对的计数，保留新计数，成功 %s',
    async (success) => {
      const { count, saved, history, holdFailures, failClear } = await playing();
      const release = holdFailures();
      count('7');
      if (!success) failClear();
      const clearing = history.clear();
      count('8');
      if (success) await clearing;
      else await expect(clearing).rejects.toThrow('清空失败');
      release();
      const expected = (success ? ['8'] : ['7', '8']).map((id) => ({ track: { ref: { id } } }));
      await vi.waitFor(() => expect(saved).toMatchObject(expected));
    },
  );
});
