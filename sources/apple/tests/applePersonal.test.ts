import { describe, expect, it } from 'vitest';
import { readMusicPersonal, shelfRef } from '../../../src/server/musicPersonal.ts';
import type { AppleAccount } from '../appleAccount.ts';
import { createApplePersonal } from '../applePersonal.ts';

const signal = new AbortController().signal;

const ART = {
  url: 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/a/artwork.jpg/{w}x{h}{c}.{f}',
  width: 1200,
  height: 1200,
};

function setup(onCall: (operation: string, input: Record<string, unknown>) => unknown) {
  const calls: { operation: string; input: Record<string, unknown> }[] = [];
  const signedOut = Promise.resolve({ state: 'signed-out' } as const);
  const account: AppleAccount = {
    call: (operation, input) => {
      const record = (input ?? {}) as Record<string, unknown>;
      calls.push({ operation, input: record });
      return Promise.resolve(onCall(operation, record));
    },
    ready: () => Promise.resolve(),
    sourceAccount: () => ({ nickname: '小明', vip: true }),
    account: () => Promise.resolve({ state: 'signed-in', profile: { storefront: 'cn' } }),
    loginStart: () => Promise.resolve({ status: 'invalid-credentials' } as const),
    login2FA: () => Promise.resolve({ status: 'session-expired' } as const),
    loginCancel: () => Promise.resolve({ cancelled: false }),
    logout: () => signedOut,
    deviceSlots: () => Promise.resolve({ total: 0, limit: 10, slots: [] }),
    removeDeviceSlot: () => Promise.resolve({ removed: true }),
  };
  return { personal: createApplePersonal(account), calls };
}

describe('Apple 云端媒体库收藏与个人推荐', () => {
  it('云端曲目收藏按目录 ID 映射、跳过上传曲并保留分页游标', async () => {
    const { personal, calls } = setup(() => ({
      total: 175,
      nextOffset: 100,
      items: [
        {
          kind: 'library-songs',
          id: 'i.1',
          catalogId: '1529218593',
          name: 'Love Is a Mighty Big Word',
          artistName: 'Sewerslvt',
          albumName: 'Draining Love Story',
          durationMs: 138057,
          playable: true,
          image: ART,
          added: '2026-12-26T14:35:11Z',
        },
        {
          kind: 'library-songs',
          id: 'i.uploaded',
          name: '本地上传曲',
          artistName: '自制',
          uploaded: true,
        },
        {
          kind: 'library-songs',
          id: 'i.dup',
          catalogId: '1529218593',
          name: 'Love Is a Mighty Big Word',
          artistName: 'Sewerslvt',
          playable: true,
        },
      ],
    }));

    const page = await personal.favorites(
      'am',
      { kind: 'track', cursor: null, library: true },
      signal,
    );
    expect(calls).toEqual([{ operation: 'library', input: { kind: 'songs', sort: '-dateAdded' } }]);
    expect(page).toMatchObject({
      nextCursor: '100',
      total: 175,
      items: [
        {
          kind: 'track',
          addedAt: Date.parse('2026-12-26T14:35:11Z'),
          item: {
            ref: { platform: 'am', id: '1529218593' },
            title: 'Love Is a Mighty Big Word',
          },
        },
      ],
    });
  });

  it('不带媒体库标记时读收藏，加入媒体库的时刻不当作收藏时间', async () => {
    const { personal, calls } = setup(() => ({
      nextOffset: null,
      items: [
        {
          kind: 'library-albums',
          id: 'l.1',
          catalogId: '9',
          name: '专辑',
          artistName: '王菲',
          added: '2026-12-26T14:35:11Z',
        },
      ],
    }));
    const page = await personal.favorites('am', { kind: 'album', cursor: '100' }, signal);
    expect(page.items).toMatchObject([{ item: { ref: { id: '9' } }, addedAt: null }]);
    expect(calls).toEqual([{ operation: 'favorites', input: { kind: 'albums', offset: 100 } }]);
  });

  it('各类收藏的 ID 逐页读全，自己建的歌单用媒体库里的 ID', async () => {
    const { personal } = setup((operation, { kind, offset }) => {
      const page = (nextOffset: number | null, ...items: object[]) => ({ nextOffset, items });
      const song = (catalogId: string) => ({
        kind: 'library-songs',
        id: `i.${catalogId}`,
        catalogId,
        name: '红豆',
        artistName: '王菲',
      });
      if (kind === 'songs') return offset ? page(null, song('2')) : page(100, song('1'));
      if (kind === 'playlists') {
        const list = { kind: 'library-playlists', id: 'p.own1', name: '我的歌单', editable: true };
        const liked = { kind: 'library-playlists', id: 'p.liked', name: '喜爱歌曲' };
        const added = { ...liked, id: 'p.x', catalogId: 'pl.a1', name: '别人的歌单' };
        return page(null, list, ...(operation === 'library' ? [added, liked] : []));
      }
      if (kind === 'artists')
        return page(null, { kind: 'library-artists', id: 'r.1', catalogId: '3', name: '高桥优' });
      return page(null);
    });
    await expect(personal.favoriteKeys('am', signal)).resolves.toEqual({
      track: ['1', '2'],
      album: [],
      artist: ['3'],
      playlist: ['p.own1'],
      editable: ['p.own1'],
      liked: expect.objectContaining({ ref: { platform: 'am', id: 'p.liked' }, title: '喜爱歌曲' }),
    });
  });

  it('写自建歌单：答实际改了哪几首，新建时答歌单；不是自建歌单或目录歌曲时不发请求', async () => {
    const { personal, calls } = setup((_operation, { op }) =>
      op === 'create' ? { changed: [], created: 'p.new1' } : { changed: ['7'] },
    );
    const add = { op: 'add', id: 'p.own1', tracks: ['7', '8'] } as const;
    expect(await personal.writePlaylist('am', add, signal)).toEqual({ changed: ['7'] });
    expect(
      await personal.writePlaylist('am', { op: 'create', name: '夜航' }, signal),
    ).toMatchObject({ created: { ref: { platform: 'am', id: 'p.new1' }, title: '夜航' } });
    for (const input of [
      { ...add, id: 'pl.a1' },
      { ...add, tracks: ['i.7'] },
      { op: 'delete', id: 'pl.a1' },
    ] as const)
      await expect(personal.writePlaylist('am', input, signal)).rejects.toMatchObject({
        code: 'invalid-request',
      });
    expect(calls).toHaveLength(2);
  });

  it('收藏与取消按种类写回，不是 Apple 的 ID 时不发请求', async () => {
    const { personal, calls } = setup(() => null);
    await personal.setFavorite('am', { kind: 'track', id: '7', on: true }, signal);
    await personal.setFavorite('am', { kind: 'playlist', id: 'pl.a1', on: false }, signal);
    expect(calls).toEqual([
      { operation: 'favorite', input: { kind: 'songs', id: '7', on: true } },
      { operation: 'favorite', input: { kind: 'playlists', id: 'pl.a1', on: false } },
    ]);
    for (const input of [
      { kind: 'track', id: 'i.7', on: true },
      { kind: 'playlist', id: '7', on: true },
    ] as const)
      await expect(personal.setFavorite('am', input, signal)).rejects.toMatchObject({
        code: 'invalid-request',
      });
    expect(calls).toHaveLength(2);
  });

  it('最近播放把专辑与歌单、单曲两份轮流排，各自保持 Apple 的次序；时刻为空，电台与重复的单曲略过', async () => {
    const { personal, calls } = setup((_op, input) => ({
      nextOffset: 20,
      items:
        input.kind === 'recent'
          ? [
              { kind: 'playlists', id: 'pl.a1', name: '歌单' },
              { kind: 'stations', id: 'ra.1', name: '电台' },
              { kind: 'albums', id: '9', name: '专辑', artistName: '王菲' },
            ]
          : [
              { kind: 'songs', id: '21', name: '红豆', artistName: '王菲' },
              { kind: 'songs', id: '21', name: '红豆', artistName: '王菲' },
              {
                kind: 'library-songs',
                id: 'i.1',
                catalogId: '22',
                name: '人间',
                artistName: '王菲',
              },
            ],
    }));
    const recent = await personal.personal('am', { kind: 'recent' }, signal);
    expect(calls).toEqual([
      { operation: 'personal', input: { kind: 'recent' } },
      { operation: 'personal', input: { kind: 'recently-played' } },
    ]);
    expect(recent).toMatchObject([
      { kind: 'playlist', playlist: { ref: { id: 'pl.a1' } }, playedAt: null },
      { kind: 'track', track: { ref: { id: '21' } }, playedAt: null },
      { kind: 'album', album: { ref: { id: '9' } }, playedAt: null },
      { kind: 'track', track: { ref: { id: '22' } }, playedAt: null },
    ]);
    expect(readMusicPersonal(recent, 'recent')).toEqual(recent);
  });

  it('云端歌单区分自建与订阅，艺人列表按名称排序', async () => {
    const { personal, calls } = setup((_op, input) => {
      if (input.kind === 'playlists') {
        return {
          total: 2,
          nextOffset: null,
          items: [
            {
              kind: 'library-playlists',
              id: 'p.own1',
              name: '我的歌单',
              editable: true,
              added: '2026-12-25T21:06:28Z',
            },
            {
              kind: 'library-playlists',
              id: 'p.sub1',
              catalogId: 'pl.b0e04e25887741ea845e1d5c88397fd4',
              name: '圣诞必备',
              image: ART,
            },
          ],
        };
      }
      return {
        total: 1,
        nextOffset: null,
        items: [{ kind: 'library-artists', id: 'r.1', catalogId: '382312646', name: '高桥优' }],
      };
    });

    const lists = await personal.favorites(
      'am',
      { kind: 'playlist', cursor: null, library: true },
      signal,
    );
    expect(lists.items).toEqual([
      {
        kind: 'playlist',
        addedAt: Date.parse('2026-12-25T21:06:28Z'),
        created: true,
        item: {
          ref: { platform: 'am', id: 'p.own1' },
          title: '我的歌单',
          cover: null,
          trackCount: null,
          kind: 'playlist',
          description: null,
          playCount: null,
          updateNote: null,
        },
      },
      {
        kind: 'playlist',
        addedAt: null,
        item: {
          ref: { platform: 'am', id: 'pl.b0e04e25887741ea845e1d5c88397fd4' },
          title: '圣诞必备',
          cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music114/v4/a/artwork.jpg/600x600bb.jpg',
          trackCount: null,
          kind: 'playlist',
          description: null,
          playCount: null,
          updateNote: null,
        },
      },
    ]);

    const artists = await personal.favorites(
      'am',
      { kind: 'artist', cursor: null, library: true },
      signal,
    );
    expect(artists.items[0]?.item.ref).toEqual({ platform: 'am', id: '382312646' });
    expect(calls[1]?.input).toEqual({ kind: 'artists', sort: 'name' });
  });

  it('各组照 Apple 的次序与标题出，最近播放除外；大卡的几组另带卡，没有组名的以来由作标题；同时取的几类只请求一次', async () => {
    const album = (id: string, releaseDate: string, rest = {}) => ({
      kind: 'albums',
      id,
      name: `专辑 ${id}`,
      artistName: '王菲',
      releaseDate,
      ...rest,
    });
    const list = (id: string, rest = {}) => ({ kind: 'playlists', id, name: id, ...rest });
    const { personal, calls } = setup(() => [
      {
        id: '19-picks',
        title: '专属精选推荐',
        items: [
          list('pl.energy', { reason: '专属推荐' }),
          { kind: 'stations', id: 'ra.1', name: '爱情', reason: '专属心情好歌' },
          album('1', '2026-12-01', { reason: '再听一次', poster: { ...ART, crop: 'SHT.A1' } }),
          // 下面两项在其余的组里也有，精选里照样出卡
          { kind: 'stations', id: 'ra.2', name: 'A', reason: '专属推荐' },
          album('3', '2020-01-01', { reason: '更多相似作品' }),
        ],
      },
      { id: '23-replay', title: '音乐回忆', items: [list('pl.replay')] },
      {
        id: '6-mixes',
        title: '专属推荐歌单',
        items: [list('pl.chill', { artistNames: 'Aimer、葵' }), list('pl.energy')],
      },
      { id: '7-recent', title: '最近播放', items: [album('2', '2020-01-01')] },
      {
        id: '15-a',
        title: '更多类似《寓言》的作品',
        label: '更多相似作品',
        about: album('9', '2000-01-01'),
        items: [album('3', '2020-01-01'), list('pl.anime')],
      },
      {
        id: '15-b',
        items: [
          album('4', '2020-01-01', {
            reason: '独家 DJ 混音',
            motions: { motionTallVideo3x4: { video: 'https://a.test/v.m3u8', poster: ART } },
          }),
        ],
      },
      {
        id: '20-radio',
        title: '专属电台推荐',
        items: [
          {
            kind: 'stations',
            id: 'ra.2',
            name: 'A',
            motions: {
              motionSquareVideo1x1: { video: 'https://a.test/square.m3u8', poster: ART },
              motionTallVideo3x4: { video: 'https://a.test/tall.m3u8', poster: ART },
            },
          },
          { kind: 'stations', id: 'ra.3', name: '直播', live: true },
        ],
      },
      {
        id: '9-new',
        title: '最新发行',
        items: [album('21', '2026-01-10'), album('22', '2026-12-01')],
      },
    ]);
    const [forYou, shelves, artistNew, picks] = await Promise.all([
      personal.personal('am', { kind: 'for-you' }, signal),
      personal.personal('am', { kind: 'shelves' }, signal),
      personal.personal('am', { kind: 'artist-new' }, signal),
      personal.personal('am', { kind: 'album-picks' }, signal),
    ]);
    expect(calls).toHaveLength(1);
    expect(forYou).toMatchObject([
      { kind: 'playlist', reason: '专属推荐', playlist: { ref: { id: 'pl.energy' } } },
      { kind: 'station', reason: '专属心情好歌', station: { ref: { id: 'ra.1' }, title: '爱情' } },
      {
        kind: 'album',
        reason: '再听一次',
        album: { ref: { id: '1' } },
        poster: expect.stringMatching(/600x800SHT\.A1\.jpg$/),
      },
      { kind: 'station', reason: '专属推荐', station: { ref: { id: 'ra.2' } } },
      { kind: 'album', reason: '更多相似作品', album: { ref: { id: '3' } } },
      { kind: 'playlist', reason: '音乐回忆', playlist: { ref: { id: 'pl.replay' } } },
      {
        kind: 'playlist',
        reason: null,
        artists: 'Aimer、葵',
        playlist: { ref: { id: 'pl.chill' } },
      },
      {
        kind: 'album',
        reason: '独家 DJ 混音',
        album: { ref: { id: '4' } },
        posterMotion: { video: 'https://a.test/v.m3u8' },
      },
    ]);
    const shown = shelves.map(({ title, items, cards }) => [
      title,
      items.map((item) => shelfRef(item).id),
      cards?.length ?? 0,
    ]);
    expect(shown).toEqual([
      ['专属精选推荐', ['pl.energy', 'ra.1', '1', 'ra.2', '3'], 5],
      ['音乐回忆', ['pl.replay'], 1],
      ['专属推荐歌单', ['pl.chill', 'pl.energy'], 2],
      ['更多类似《寓言》的作品', ['3', 'pl.anime'], 0],
      ['独家 DJ 混音', ['4'], 1],
      ['专属电台推荐', ['ra.2'], 0],
      ['最新发行', ['21', '22'], 0],
    ]);
    expect(shelves[3]?.about).toMatchObject({ label: '更多相似作品', album: { ref: { id: '9' } } });
    expect(shelves[0]?.about).toBeUndefined();
    expect(shelves[5]?.items[0]).toMatchObject({
      station: {
        motion: { video: 'https://a.test/square.m3u8' },
        posterMotion: { video: 'https://a.test/tall.m3u8' },
      },
    });
    expect(artistNew.map((item) => item.ref.id)).toEqual(['22', '21']);
    expect(picks.map((item) => item.ref.id)).toEqual(['1', '3', '4']);
    expect(readMusicPersonal(forYou, 'for-you')).toEqual(forYou);
    expect(readMusicPersonal(shelves, 'shelves')).toEqual(shelves);
  });

  it('电台的下一批曲目按电台 ID 取，没给或不是电台 ID 时拒绝', async () => {
    const { personal, calls } = setup(() => [
      { kind: 'songs', id: '7', name: '红豆', artistName: '王菲' },
    ]);
    const tracks = await personal.personal('am', { kind: 'radio', seed: 'ra.q-1' }, signal);
    expect(tracks.map((track) => track.ref.id)).toEqual(['7']);
    expect(calls).toEqual([{ operation: 'station', input: { id: 'ra.q-1' } }]);
    for (const seed of [undefined, '100', 'ra.1/../me'])
      await expect(
        personal.personal('am', { kind: 'radio', ...(seed ? { seed } : {}) }, signal),
      ).rejects.toMatchObject({ code: 'invalid-request' });
  });

  it('相似歌曲按种子去取，同一首只留一份，读不出的略过；种子不是目录 ID 时不发请求', async () => {
    const song = (id: string) => ({ kind: 'songs', id, name: `曲目 ${id}`, artistName: '王菲' });
    const { personal, calls } = setup(() => [song('1'), song('2'), song('1'), { kind: 'songs' }]);
    const tracks = await personal.personal('am', { kind: 'similar', seed: '100' }, signal);
    expect(tracks.map((track) => track.ref)).toEqual([
      { platform: 'am', id: '1' },
      { platform: 'am', id: '2' },
    ]);
    for (const seed of ['i.1', undefined])
      await expect(
        personal.personal('am', { kind: 'similar', seed }, signal),
      ).rejects.toMatchObject({ code: 'invalid-request' });
    expect(calls).toEqual([{ operation: 'similar', input: { id: '100' } }]);
  });
});
