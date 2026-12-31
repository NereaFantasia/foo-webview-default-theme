import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startMusicClient } from '../../../src/playback/musicClient.ts';
import {
  allOnlineTracks,
  onlineListKey,
  startOnlineLists,
  type OnlineList,
} from '../../../src/playback/onlineLists.ts';
import { BackendRequestError } from '../../../src/server/backendConnection.ts';
import { musicAlbum, musicPlaylist, musicTrack } from '../../fixtures/music.ts';

interface Call {
  readonly body: Record<string, unknown>;
  readonly signal: AbortSignal | undefined;
  answer(data: unknown): void;
  fail(code: string): void;
  /** 后端还没连上：请求当即被拒，不是后端答的失败。 */
  unreachable(): void;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** `holdSaved` 时读存档的请求收进 `saved` 由用例应答，否则当即答没有存档 */
function setup({ holdSaved = false }: { holdSaved?: boolean } = {}) {
  const calls: Call[] = [];
  const saved: Call[] = [];
  const client = startMusicClient({
    request: (path, body, options) =>
      new Promise((resolve, reject) => {
        if (path === '/music/list-saved' && !holdSaved) {
          resolve({ protocol: 1, success: true, data: null });
          return;
        }
        (path === '/music/list-saved' ? saved : calls).push({
          body: { ...(body as Record<string, unknown>) },
          signal: options?.signal,
          answer: (data) => resolve({ protocol: 1, success: true, data }),
          fail: (code) =>
            reject(
              new BackendRequestError(503, {
                protocol: 1,
                success: false,
                error: { code, message: code },
              }),
            ),
          unreachable: () => reject(new Error('本地后端尚未连接')),
        });
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason));
      }),
  });
  const store = createStore();
  const port = atom<number | null>(null);
  const lists = startOnlineLists(store, client, port);
  onTestFinished(() => {
    lists.dispose();
    client.dispose();
  });
  const stateOf = (list: OnlineList) => store.get(lists.lists).get(onlineListKey(list));
  return { calls, saved, client, store, port, lists, stateOf };
}

const album = (id: string): OnlineList => ({ kind: 'album', ref: { platform: 'wy', id } });
const playlist: OnlineList = { kind: 'playlist', ref: { platform: 'wy', id: '9' } };
const page = (owner: unknown, ids: string[], nextCursor: string | null, total: number | null) => ({
  owner,
  items: ids.map((id) => musicTrack(id)),
  nextCursor,
  total,
  discardedCount: 0,
});

describe('在线列表数据', () => {
  it('曲目在主题里改过：去掉给出的几首并减总数；没给时有页面在看就重取，没人看就丢掉', async () => {
    const { calls, lists, stateOf } = setup();
    const list: OnlineList = { kind: 'playlist', ref: { platform: 'wy', id: '9' } };
    const page = (...ids: string[]) => ({
      owner: musicPlaylist('9'),
      items: ids.map((id) => musicTrack(id)),
      nextCursor: null,
      total: ids.length,
      discardedCount: 0,
    });
    const ids = () => stateOf(list)?.items.map((track) => track.ref.id);
    const release = lists.want(list);
    calls[0]?.answer(page('1', '2', '3'));
    await settle();
    lists.changed(list, new Set(['2']));
    expect(ids()).toEqual(['1', '3']);
    expect(stateOf(list)?.total).toBe(2);
    lists.changed(list);
    expect(ids()).toEqual(['1', '3']);
    calls[1]?.answer(page('2', '1', '3'));
    await settle();
    expect(ids()).toEqual(['2', '1', '3']);
    release();
    lists.changed(list);
    expect(stateOf(list)).toBeUndefined();
  });

  it('要求核对的页面：手上那份过了一分钟时先照旧显示，再取第一页，变了才换上', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    const { calls, lists, stateOf } = setup();
    const owner = musicPlaylist('9');
    const ids = () => stateOf(playlist)?.items.map((item) => item.ref.id);
    const open = () => lists.want(playlist, true)();
    open();
    calls[0]?.answer(page(owner, ['1', '2'], null, 2));
    await settle();
    open();
    expect(calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 60_000);
    lists.want(playlist)();
    expect(calls).toHaveLength(1);
    open();
    expect(calls).toHaveLength(2);
    expect(ids()).toEqual(['1', '2']);
    calls[1]?.answer(page(owner, ['3', '1', '2'], null, 3));
    await settle();
    expect(ids()).toEqual(['3', '1', '2']);
    vi.setSystemTime(Date.now() + 60_000);
    open();
    calls[2]?.fail('upstream-unavailable');
    await settle();
    expect(stateOf(playlist)?.phase).toBe('ready');
    expect(ids()).toEqual(['3', '1', '2']);
  });

  it('几处同时要同一张只取一次，放手后留着，回来不重取', async () => {
    const { calls, lists, stateOf } = setup();
    const first = lists.want(album('5'));
    const second = lists.want(album('5'));
    expect(stateOf(album('5'))).toMatchObject({ phase: 'loading' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      kind: 'album',
      ref: { platform: 'wy', id: '5' },
      cursor: null,
    });
    calls[0]?.answer(page(musicAlbum('5'), ['1', '2'], null, 2));
    await settle();
    expect(stateOf(album('5'))).toMatchObject({
      phase: 'ready',
      owner: { title: '专辑 5' },
      total: 2,
      cursor: null,
    });
    first();
    second();
    lists.want(album('5'))();
    expect(calls).toHaveLength(1);
  });

  it('没人看的至多留 4 张，从最早放手的丢，丢掉时作废在途的请求', async () => {
    const { calls, lists, stateOf } = setup();
    for (const id of ['1', '2', '3', '4', '5']) lists.want(album(id))();
    expect(stateOf(album('1'))).toBeUndefined();
    expect(calls[0]?.signal?.aborted).toBe(true);
    calls[0]?.answer(page(musicAlbum('1'), ['1'], null, 1));
    await settle();
    expect(stateOf(album('1'))).toBeUndefined();
    expect(stateOf(album('5'))).toMatchObject({ phase: 'loading' });
  });

  it('第一页失败记下原因，重试再取', async () => {
    const { calls, lists, stateOf } = setup();
    lists.want(album('5'));
    calls[0]?.fail('not-found');
    await settle();
    expect(stateOf(album('5'))).toMatchObject({ phase: 'failed', failure: 'not-found' });
    lists.retry(album('5'));
    expect(calls).toHaveLength(2);
    expect(stateOf(album('5'))).toMatchObject({ phase: 'loading', failure: null });
  });

  it('存档先到时先显示；第一页与开头、总数都相同时留着已显示的各页与游标，只换列表本身', async () => {
    const { calls, saved, lists, stateOf } = setup({ holdSaved: true });
    lists.want(playlist);
    saved[0]?.answer([
      page(musicPlaylist('9'), ['1', '2'], '2', 5),
      page(musicPlaylist('9'), ['3', '4'], '4', 5),
    ]);
    await settle();
    expect(stateOf(playlist)).toMatchObject({ phase: 'ready', cursor: '4', total: 5 });
    calls[0]?.answer(page(musicPlaylist('9', { title: '改名' }), ['1', '2'], '2', 5));
    await settle();
    expect(stateOf(playlist)?.items.map((track) => track.ref.id)).toEqual(['1', '2', '3', '4']);
    expect(stateOf(playlist)).toMatchObject({ cursor: '4', owner: { title: '改名' } });
  });

  it('第一页的 revision 与存档不同时换成第一页，即使开头与总数相同', async () => {
    const { calls, saved, lists, stateOf } = setup({ holdSaved: true });
    lists.want(playlist);
    saved[0]?.answer([
      page(musicPlaylist('9', { revision: 'a' }), ['1', '2'], '2', 5),
      page(musicPlaylist('9', { revision: 'a' }), ['3', '4'], '4', 5),
    ]);
    await settle();
    expect(stateOf(playlist)?.items).toHaveLength(4);
    calls[0]?.answer(page(musicPlaylist('9', { revision: 'b' }), ['1', '2'], '2', 5));
    await settle();
    expect(stateOf(playlist)?.items.map((track) => track.ref.id)).toEqual(['1', '2']);
    expect(stateOf(playlist)).toMatchObject({ cursor: '2', owner: { revision: 'b' } });
  });

  it('第一页与存档不同时换成第一页，在途的续页作废；存档晚于第一页到时不用', async () => {
    const { calls, saved, lists, stateOf } = setup({ holdSaved: true });
    lists.want(playlist);
    saved[0]?.answer([page(musicPlaylist('9'), ['1', '2'], '2', 4)]);
    await settle();
    const more = lists.more(playlist);
    calls[0]?.answer(page(musicPlaylist('9'), ['0', '1'], '2', 5));
    await settle();
    calls[1]?.answer(page(musicPlaylist('9'), ['3', '4'], null, 4));
    await more;
    expect(stateOf(playlist)?.items.map((track) => track.ref.id)).toEqual(['0', '1']);
    expect(stateOf(playlist)).toMatchObject({ total: 5, loadingMore: false });

    lists.want(album('5'));
    calls[2]?.answer(page(musicAlbum('5'), ['1'], null, 1));
    await settle();
    saved[1]?.answer([page(musicAlbum('5'), ['9'], null, 1)]);
    await settle();
    expect(stateOf(album('5'))?.items.map((track) => track.ref.id)).toEqual(['1']);
  });

  it('第一页取不到时存档照常留着', async () => {
    const { calls, saved, lists, stateOf } = setup({ holdSaved: true });
    lists.want(album('5'));
    saved[0]?.answer([page(musicAlbum('5'), ['1', '2'], null, 2)]);
    await settle();
    calls[0]?.fail('timeout');
    await settle();
    expect(stateOf(album('5'))).toMatchObject({ phase: 'ready', failure: null });
    expect(stateOf(album('5'))?.items).toHaveLength(2);
  });

  it('歌单续页接在后面、按身份去重，取到最后一页就停；续页失败可重试', async () => {
    const { calls, lists, stateOf } = setup();
    lists.want(playlist);
    calls[0]?.answer(page(musicPlaylist('9'), ['1', '2'], '2', 4));
    await settle();
    const more = lists.more(playlist);
    expect(stateOf(playlist)).toMatchObject({ loadingMore: true });
    expect(calls[1]?.body).toMatchObject({ cursor: '2' });
    calls[1]?.fail('timeout');
    await more;
    expect(stateOf(playlist)).toMatchObject({ loadingMore: false, moreFailed: true });
    lists.retry(playlist);
    calls[2]?.answer(page(musicPlaylist('9'), ['2', '3', '4'], null, 4));
    await settle();
    expect(stateOf(playlist)?.items.map((track) => track.ref.id)).toEqual(['1', '2', '3', '4']);
    expect(stateOf(playlist)).toMatchObject({ cursor: null, moreFailed: false });
    await lists.more(playlist);
    expect(calls).toHaveLength(3);
  });

  it('要封面时只读手上的列表与存档，不向平台请求；没有存档、读不出时答 null', async () => {
    const { calls, saved, lists } = setup({ holdSaved: true });
    const cover = 'https://example.test/9.jpg';
    const stored = lists.cover(playlist);
    saved[0]?.answer([page(musicPlaylist('9', { cover }), ['1'], null, 1)]);
    await expect(stored).resolves.toBe(cover);
    const missing = lists.cover(playlist);
    saved[1]?.answer(null);
    await expect(missing).resolves.toBeNull();
    const unreachable = lists.cover(playlist);
    saved[2]?.unreachable();
    await expect(unreachable).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('读到过的封面下一次不等读取就能给出；读不到了就不再给', async () => {
    const { saved, lists } = setup({ holdSaved: true });
    const cover = 'https://example.test/9.jpg';
    expect(lists.lastCover(playlist)).toBeUndefined();
    const first = lists.cover(playlist);
    saved[0]?.answer([page(musicPlaylist('9', { cover }), ['1'], null, 1)]);
    await first;
    expect(lists.lastCover(playlist)).toBe(cover);
    const gone = lists.cover(playlist);
    saved[1]?.answer(null);
    await gone;
    expect(lists.lastCover(playlist)).toBeUndefined();
  });

  it('整张起播时从头取到尾、按身份去重；后面某页取不到时答已取到的，第一页取不到时失败', async () => {
    const { calls, client } = setup();
    const all = allOnlineTracks(client, playlist, 10);
    calls[0]?.answer(page(musicPlaylist('9'), ['1', '2'], '2', null));
    await settle();
    calls[1]?.answer(page(musicPlaylist('9'), ['2', '3'], '4', null));
    await settle();
    calls[2]?.fail('timeout');
    expect((await all).map((track) => track.ref.id)).toEqual(['1', '2', '3']);
    expect(calls.map((call) => call.body['cursor'])).toEqual([null, '2', '4']);
    const failing = allOnlineTracks(client, playlist, 10);
    calls[3]?.fail('upstream-unavailable');
    await expect(failing).rejects.toThrow();
  });

  it('不给上限时必须取全，后面某页取不到就失败', async () => {
    const { calls, client } = setup();
    const all = allOnlineTracks(client, playlist);
    calls[0]?.answer(page(musicPlaylist('9'), ['1', '2'], '2', null));
    await settle();
    calls[1]?.fail('timeout');
    await expect(all).rejects.toThrow();
  });

  it('整张起播至多取到上限，够了就不再取下一页', async () => {
    const { calls, client } = setup();
    const all = allOnlineTracks(client, playlist, 3);
    calls[0]?.answer(page(musicPlaylist('9'), ['1', '2'], '2', null));
    await settle();
    calls[1]?.answer(page(musicPlaylist('9'), ['3', '4'], '4', null));
    expect((await all).map((track) => track.ref.id)).toEqual(['1', '2', '3']);
    expect(calls).toHaveLength(2);
  });

  it('对象菜单要曲目：手上有就直接给，没有取第一页，取不到答 null', async () => {
    const { calls, lists } = setup();
    lists.want(album('5'));
    calls[0]?.answer(page(musicAlbum('5'), ['1'], null, 1));
    await settle();
    expect((await lists.tracks(album('5')))?.map((track) => track.ref.id)).toEqual(['1']);
    expect(calls).toHaveLength(1);
    const pending = lists.tracks(album('6'));
    calls[1]?.answer(page(musicAlbum('6'), ['7', '8'], null, 2));
    expect((await pending)?.map((track) => track.ref.id)).toEqual(['7', '8']);
    const failing = lists.tracks(album('7'));
    calls[2]?.fail('upstream-unavailable');
    expect(await failing).toBeNull();
  });

  it('后端还没连上时没取到的，连上后有页面在看的自己重取；上游失败与没人看的不重取', async () => {
    const { calls, store, port, lists, stateOf } = setup();
    lists.want(album('1'));
    const release = lists.want(album('2'));
    lists.want(album('3'));
    calls[0]?.unreachable();
    calls[1]?.unreachable();
    calls[2]?.fail('upstream-unavailable');
    await settle();
    expect(stateOf(album('1'))).toMatchObject({ phase: 'failed', failure: 'backend-unavailable' });
    expect(stateOf(album('3'))).toMatchObject({ phase: 'failed', failure: 'upstream-unavailable' });
    release();
    store.set(port, 51234);
    await settle();
    expect(calls.map((call) => call.body['ref'])).toEqual([
      { platform: 'wy', id: '1' },
      { platform: 'wy', id: '2' },
      { platform: 'wy', id: '3' },
      { platform: 'wy', id: '1' },
    ]);
    expect(stateOf(album('1'))?.phase).toBe('loading');
  });
});
