import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { startAccountFavorites } from '../../../src/playback/accountFavorites.ts';
import { MusicClientError, type MusicClient } from '../../../src/playback/musicClient.ts';
import type { MusicStatusRead } from '../../../src/playback/musicStatus.ts';
import {
  FAVORITE_KINDS,
  readAccountFavoriteList,
  readAccountFavoriteSnapshot,
  type AccountFavoriteKeys,
  type AccountFavoriteList,
  type FavoriteKind,
} from '../../../src/server/musicFavorites.ts';
import {
  musicPlaylist,
  musicStatusRead,
  musicStatusSources,
  musicTrack,
} from '../../fixtures/music.ts';

/** 网易云登录着、昵称是 `nickname`、四类都能写回的状态；给 null 是退出了登录 */
function signedIn(nickname: string | null): MusicStatusRead {
  const sources = musicStatusSources(['wy'], nickname === null ? null : { nickname, vip: false });
  return musicStatusRead(
    sources.map((source) => ({
      ...source,
      capabilities: {
        ...source.capabilities,
        favoriteWrites: FAVORITE_KINDS,
        playlists: { nameLimit: 40 },
      },
    })),
  );
}

const NO_KEYS: AccountFavoriteKeys = { track: [], album: [], artist: [], playlist: [] };

const page = (ids: readonly string[], nextCursor: string | null, total: number) => ({
  items: ids.map((id) => ({ kind: 'track' as const, item: musicTrack(id), addedAt: Number(id) })),
  nextCursor,
  total,
});

/** 每次取一页交出一个由测试决定何时答回的应答；`saved` 是后端存下的曲目收藏 */
function setup(keys: AccountFavoriteKeys = NO_KEYS, saved: AccountFavoriteList | null = null) {
  const store = createStore();
  const accountFavoriteKeys = vi.fn(async () => keys);
  const setAccountFavorite = vi.fn(async () => {});
  const writeAccountPlaylist = vi.fn<MusicClient['writeAccountPlaylist']>(async (_, input) =>
    input.op === 'create'
      ? { changed: [], created: musicPlaylist('9', { title: input.name, trackCount: 0 }) }
      : { changed: input.op === 'delete' ? [] : input.tracks },
  );
  const status = atom(signedIn('听众'));
  const replies: {
    readonly cursor: string | null;
    readonly library: boolean;
    resolve(value: AccountFavoriteList): void;
    reject(error: Error): void;
  }[] = [];
  const service = startAccountFavorites(store, {
    client: {
      accountFavorites: <K extends FavoriteKind>(input: {
        readonly kind: K;
        readonly cursor: string | null;
        readonly library?: true;
      }) =>
        new Promise<AccountFavoriteList<K>>((resolve, reject) => {
          replies.push({
            cursor: input.cursor,
            library: input.library === true,
            resolve: (value) => {
              const list = readAccountFavoriteList(value, input.kind);
              if (list) resolve(list);
              else reject(new Error('应答的种类与请求不符'));
            },
            reject,
          });
        }),
      savedAccountFavorites: async (_platform, kind) =>
        saved && readAccountFavoriteSnapshot({ ...saved, savedAt: 1 }, kind),
      accountFavoriteKeys,
      setAccountFavorite,
      writeAccountPlaylist,
    },
    status: { state: status },
  });
  const read = () => store.get(service.read('wy', 'track'));
  const ids = () => read().entries.map((entry) => entry.item.ref.id);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    store,
    status,
    service,
    replies,
    read,
    ids,
    flush,
    accountFavoriteKeys,
    setAccountFavorite,
    writeAccountPlaylist,
  };
}

describe('账号收藏', () => {
  it('按页读全，读到的几页先给出；两页之间重复的只留一份', async () => {
    const { service, replies, read, ids, flush } = setup();
    service.want('wy', 'track');
    replies[0]?.resolve(page(['3', '2'], '2', 3));
    await flush();
    expect(read()).toMatchObject({ phase: 'loading', total: 3 });
    expect(ids()).toEqual(['3', '2']);
    expect(replies[1]?.cursor).toBe('2');
    replies[1]?.resolve(page(['2', '1'], null, 3));
    await flush();
    expect(read().phase).toBe('ready');
    expect(ids()).toEqual(['3', '2', '1']);
  });

  it('再次打开时先给上次读到的，后台读完整份才换上；重读失败留着旧的', async () => {
    const { service, replies, read, ids, flush } = setup();
    const release = service.want('wy', 'track');
    replies[0]?.resolve(page(['1'], null, 1));
    await flush();
    release();
    const again = service.want('wy', 'track');
    replies[1]?.resolve(page(['2'], '1', 2));
    await flush();
    expect(read().phase).toBe('ready');
    expect(ids()).toEqual(['1']);
    replies[2]?.resolve(page(['1'], null, 2));
    await flush();
    expect(ids()).toEqual(['2', '1']);
    again();
    service.want('wy', 'track');
    replies[3]?.reject(new MusicClientError('rate-limited'));
    await flush();
    expect(read().phase).toBe('ready');
    expect(ids()).toEqual(['2', '1']);
  });

  it('收藏与云端媒体库各读各的；退出登录时两份都清掉', async () => {
    const { store, status, service, replies, ids, flush } = setup();
    const library = () => store.get(service.read('wy', 'track', true));
    service.want('wy', 'track');
    service.want('wy', 'track', true);
    expect(replies.map((reply) => reply.library)).toEqual([false, true]);
    replies[0]?.resolve(page(['1'], null, 1));
    replies[1]?.resolve(page(['2', '1'], null, 2));
    await flush();
    expect(ids()).toEqual(['1']);
    expect(library().entries.map((entry) => entry.item.ref.id)).toEqual(['2', '1']);
    store.set(status, signedIn(null));
    expect(ids()).toEqual([]);
    expect(library().phase).toBe('idle');
  });

  it('只看着云端媒体库时也重读身份表，在别处改过的收藏反映到心形上', async () => {
    const { store, service, flush, accountFavoriteKeys } = setup();
    await flush();
    accountFavoriteKeys.mockResolvedValueOnce({ ...NO_KEYS, track: ['7'] });
    service.want('wy', 'track', true);
    await flush();
    expect(store.get(service.has('wy', 'track', '7'))).toBe(true);
  });

  it('启动后第一次读先给后端存下的那份，读全后换上；这次读失败时留着存下的', async () => {
    const { service, replies, read, ids, flush } = setup(NO_KEYS, page(['1'], null, 1));
    const release = service.want('wy', 'track');
    await flush();
    expect(read().phase).toBe('ready');
    expect(ids()).toEqual(['1']);
    replies[0]?.resolve(page(['2'], '2', 2));
    await flush();
    expect(ids()).toEqual(['1']);
    replies[1]?.resolve(page(['1'], null, 2));
    await flush();
    expect(ids()).toEqual(['2', '1']);
    release();
    const second = setup(NO_KEYS, page(['1'], null, 1));
    second.service.want('wy', 'track');
    await second.flush();
    second.replies[0]?.reject(new MusicClientError('rate-limited'));
    await second.flush();
    expect(second.read().phase).toBe('ready');
    expect(second.ids()).toEqual(['1']);
  });

  it('给出旧条目时重读失败记下原因，重试读成后清掉', async () => {
    const { service, replies, read, ids, flush } = setup(NO_KEYS, page(['1'], null, 1));
    service.want('wy', 'track');
    await flush();
    replies[0]?.reject(new MusicClientError('rate-limited'));
    await flush();
    expect(read()).toMatchObject({ phase: 'ready', failure: 'rate-limited' });
    expect(ids()).toEqual(['1']);
    service.retry('wy', 'track');
    expect(replies).toHaveLength(2);
    replies[1]?.resolve(page(['1'], null, 1));
    await flush();
    expect(read()).toMatchObject({ phase: 'ready', failure: null });
  });

  it('重读到的第一页与给出的开头一致、总数相同时不再往下读，留着给出的', async () => {
    const { service, replies, read, ids, flush } = setup(NO_KEYS, page(['3', '2', '1'], null, 3));
    service.want('wy', 'track');
    await flush();
    replies[0]?.resolve(page(['3', '2'], '2', 3));
    await flush();
    expect(replies).toHaveLength(1);
    expect(read().phase).toBe('ready');
    expect(ids()).toEqual(['3', '2', '1']);
  });

  it('重读到的第一页多了一项、总数也变了时读到最后一页再换上', async () => {
    const { service, replies, ids, flush } = setup(NO_KEYS, page(['3', '2', '1'], null, 3));
    service.want('wy', 'track');
    await flush();
    replies[0]?.resolve(page(['4', '3'], '2', 4));
    await flush();
    expect(replies[1]?.cursor).toBe('2');
    expect(ids()).toEqual(['3', '2', '1']);
    replies[1]?.resolve(page(['2', '1'], null, 4));
    await flush();
    expect(ids()).toEqual(['4', '3', '2', '1']);
  });

  it('手动刷新不按第一页认定没变，照常读到最后一页', async () => {
    const { service, replies, flush } = setup(NO_KEYS, page(['3', '2', '1'], null, 3));
    service.want('wy', 'track');
    await flush();
    replies[0]?.resolve(page(['3', '2'], '2', 3));
    await flush();
    const done = service.refresh('wy');
    replies.at(-1)?.resolve(page(['3', '2'], '2', 3));
    await flush();
    expect(replies.at(-1)?.cursor).toBe('2');
    replies.at(-1)?.resolve(page(['1'], null, 3));
    expect(await done).toBe(true);
  });

  it('第一次读失败记下原因，重试从头读', async () => {
    const { service, replies, read, ids, flush } = setup();
    service.want('wy', 'track');
    replies[0]?.reject(new MusicClientError('authentication'));
    await flush();
    expect(read()).toMatchObject({ phase: 'failed', failure: 'authentication' });
    service.retry('wy', 'track');
    replies[1]?.resolve(page(['1'], null, 1));
    await flush();
    expect(read().phase).toBe('ready');
    expect(ids()).toEqual(['1']);
  });

  it('退出登录或换了账号时清掉读到的，在途的应答作废，有人要的重读', async () => {
    const { store, status, service, replies, read, ids, flush } = setup();
    service.want('wy', 'track');
    replies[0]?.resolve(page(['1'], null, 1));
    await flush();
    service.want('wy', 'album');
    store.set(status, signedIn('另一个人'));
    expect(read().phase).toBe('loading');
    expect(ids()).toEqual([]);
    store.set(status, signedIn(null));
    replies.at(-2)?.resolve(page(['9'], null, 1));
    await flush();
    expect(read().phase).toBe('idle');
    expect(ids()).toEqual([]);
  });

  it('收藏保存位置：登录了、能写回、没选本地收藏时是账号，身份表登录了就读', async () => {
    const { store, service, flush } = setup({ ...NO_KEYS, track: ['1'] });
    await flush();
    expect(store.get(service.placeOf('wy', 'track'))).toBe('account');
    expect(store.get(service.has('wy', 'track', '1'))).toBe(true);
    expect(store.get(service.has('wy', 'track', '2'))).toBe(false);
    service.setPlace('wy', 'local');
    expect(store.get(service.place('wy'))).toBe('local');
    expect(store.get(service.placeOf('wy', 'track'))).toBe('local');
    // 选了本地收藏仍留着身份表，「收藏到」菜单要标出账号里收着的
    expect(store.get(service.has('wy', 'track', '1'))).toBe(true);
    service.setPlace('wy', 'account');
    expect(store.get(service.placeOf('wy', 'track'))).toBe('account');
  });

  it('没登录或平台不能写回时保存到本地收藏，不读身份表', async () => {
    const { store, status, service, flush, accountFavoriteKeys } = setup();
    store.set(status, signedIn(null));
    await flush();
    expect(store.get(service.placeOf('wy', 'track'))).toBe('local');
    expect(store.get(service.placeOf('tx', 'track'))).toBe('local');
    accountFavoriteKeys.mockClear();
    store.set(
      status,
      musicStatusRead(musicStatusSources(['wy'], { nickname: '听众', vip: false })),
    );
    await flush();
    expect(store.get(service.placeOf('wy', 'album'))).toBe('local');
    expect(accountFavoriteKeys).not.toHaveBeenCalled();
  });

  it('写入立即生效，收藏的加进读到过的条目、取消的留着；失败时撤回并记下原因', async () => {
    const { store, service, replies, ids, flush, setAccountFavorite } = setup({
      ...NO_KEYS,
      track: ['1'],
    });
    await flush();
    service.want('wy', 'track');
    replies[0]?.resolve(page(['1'], null, 1));
    await flush();
    const added = service.set('track', musicTrack('2').ref, musicTrack('2'), true);
    expect(store.get(service.has('wy', 'track', '2'))).toBe(true);
    expect(ids()).toEqual(['2', '1']);
    expect(await added).toBe(true);
    expect(setAccountFavorite).toHaveBeenCalledWith('wy', { kind: 'track', id: '2', on: true });
    setAccountFavorite.mockRejectedValueOnce(new MusicClientError('rate-limited'));
    const removed = service.set('track', musicTrack('1').ref, null, false);
    expect(store.get(service.has('wy', 'track', '1'))).toBe(false);
    // 取消的条目留着，收藏页里能点回来
    expect(ids()).toEqual(['2', '1']);
    expect(await removed).toBe(false);
    expect(store.get(service.has('wy', 'track', '1'))).toBe(true);
    expect(store.get(service.notice)).toBe('rate-limited');
    // 失败后按平台此刻的为准重读条目
    replies.at(-1)?.resolve(page(['2', '1'], null, 2));
    await flush();
    expect(ids()).toEqual(['2', '1']);
  });

  it('没带快照的收藏写成功后，收藏页正在看这一类就重读，新收的出现在条目里', async () => {
    const { service, replies, ids, flush } = setup();
    await flush();
    service.want('wy', 'track');
    replies[0]?.resolve(page(['1'], null, 1));
    await flush();
    expect(await service.set('track', musicTrack('5').ref, null, true)).toBe(true);
    expect(replies).toHaveLength(2);
    replies[1]?.resolve(page(['5', '1'], null, 2));
    await flush();
    expect(ids()).toEqual(['5', '1']);
  });

  it('手动刷新重读身份表与有人要的条目，读完前照旧给出旧的；读失败时留着旧的并答失败', async () => {
    const { store, service, replies, ids, flush, accountFavoriteKeys } = setup({
      ...NO_KEYS,
      track: ['1'],
    });
    await flush();
    service.want('wy', 'track');
    replies[0]?.resolve(page(['1'], null, 1));
    await flush();
    accountFavoriteKeys.mockResolvedValueOnce({ ...NO_KEYS, track: ['1', '7'] });
    const done = service.refresh('wy');
    expect(ids()).toEqual(['1']);
    replies.at(-1)?.resolve(page(['7', '1'], null, 2));
    expect(await done).toBe(true);
    expect(ids()).toEqual(['7', '1']);
    expect(store.get(service.has('wy', 'track', '7'))).toBe(true);
    const failed = service.refresh('wy');
    replies.at(-1)?.reject(new MusicClientError('rate-limited'));
    expect(await failed).toBe(false);
    expect(ids()).toEqual(['7', '1']);
  });

  it('换了账号时清掉身份表并重读', async () => {
    const { store, status, service, flush, accountFavoriteKeys } = setup({
      ...NO_KEYS,
      track: ['1'],
    });
    await flush();
    accountFavoriteKeys.mockResolvedValueOnce({ ...NO_KEYS, track: ['5'] });
    store.set(status, signedIn('另一个人'));
    expect(store.get(service.has('wy', 'track', '1'))).toBeNull();
    await flush();
    expect(store.get(service.has('wy', 'track', '5'))).toBe(true);
  });

  it('能加歌的歌单只列可编辑的；加歌、移除、新建与删除写成后，首数与列表随即更新', async () => {
    const lists = (...ids: string[]) => ({
      items: ids.map((id) => ({
        kind: 'playlist' as const,
        item: musicPlaylist(id, { trackCount: 5 }),
        addedAt: null,
        created: true as const,
      })),
      nextCursor: null,
      total: ids.length,
    });
    const liked = musicPlaylist('1', { title: '我喜欢的音乐' });
    const { service, store, replies, flush, writeAccountPlaylist } = setup({
      ...NO_KEYS,
      created: ['1', '7', '8'],
      editable: ['7'],
      liked,
    });
    service.wantOwnLists('wy');
    replies[0]?.resolve(lists('7', '8'));
    await flush();
    const own = () =>
      store.get(service.ownLists('wy')).items.map(({ ref, trackCount }) => [ref.id, trackCount]);
    expect(own()).toEqual([['7', 5]]);
    expect(store.get(service.liked('wy'))).toEqual(liked);
    expect(store.get(service.playlistNames('wy'))).toBe(40);

    await service.writePlaylist('wy', { op: 'add', id: '7', tracks: ['a', 'b'] });
    expect(own()).toEqual([['7', 7]]);
    await service.writePlaylist('wy', { op: 'remove', id: '7', tracks: ['a'] });
    expect(own()).toEqual([['7', 6]]);
    await service.writePlaylist('wy', { op: 'create', name: '夜航' });
    expect(own()).toEqual([
      ['9', 0],
      ['7', 6],
    ]);
    expect(store.get(service.editable('wy', '9'))).toBe(true);
    await service.writePlaylist('wy', { op: 'delete', id: '9' });
    expect(own()).toEqual([['7', 6]]);
    expect(store.get(service.editable('wy', '9'))).toBe(false);

    writeAccountPlaylist.mockClear();
    const many = Array.from({ length: 150 }, (_, index) => String(index));
    expect(await service.writePlaylist('wy', { op: 'add', id: '7', tracks: many })).toEqual({
      changed: many,
    });
    expect(writeAccountPlaylist).toHaveBeenCalledTimes(2);
    expect(own()).toEqual([['7', 156]]);
  });

  it('第一次读与手动刷新期间记为正在同步，读成或读失败后撤下', async () => {
    const { service, store, replies, flush } = setup();
    const syncing = () => store.get(service.syncing('wy'));
    service.want('wy', 'track');
    expect(syncing()).toBe(true);
    replies[0]?.resolve(page(['1'], null, 1));
    await flush();
    expect(syncing()).toBe(false);

    const refreshed = service.refresh('wy');
    expect(syncing()).toBe(true);
    replies[1]?.reject(new MusicClientError('timeout'));
    await refreshed;
    expect(syncing()).toBe(false);
  });

  it('写歌单失败时抛出，读到的首数不动', async () => {
    const { service, writeAccountPlaylist } = setup();
    writeAccountPlaylist.mockRejectedValueOnce(new MusicClientError('timeout'));
    await expect(
      service.writePlaylist('wy', { op: 'add', id: '7', tracks: ['a'] }),
    ).rejects.toMatchObject({ code: 'timeout' });
    await expect(
      service.writePlaylist('wy', { op: 'add', id: '7', tracks: ['a'] }),
    ).resolves.toEqual({ changed: ['a'] });
  });
});
