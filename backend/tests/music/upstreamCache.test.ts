import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openUpstreamCache, type UpstreamCache } from '../../music/upstreamCache.ts';
import { markPartial } from '../../../src/server/musicSource.ts';
import { musicAlbum, musicPlaylist, musicTrack } from '../../../tests/fixtures/music.ts';

const OPEN: UpstreamCache[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const cache of OPEN.splice(0)) cache.close();
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

const HOUR = 3_600_000;
/** 本地时间 2026-12-16 5:00 */
const DAWN = new Date(2026, 11, 16, 5, 0).getTime();

async function setup() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-upstream-')));
  DIRECTORIES.push(directory);
  const path = join(directory, 'upstream.sqlite');
  const clock = { now: DAWN };
  const open = () => {
    const cache = openUpstreamCache(path, () => clock.now);
    OPEN.push(cache);
    return cache;
  };
  return { clock, open, path, cache: open() };
}

const signal = () => new AbortController().signal;
const playlists = (...ids: string[]) => ids.map((id) => musicPlaylist(id));
const radars = (id: string) => [{ playlist: musicPlaylist(id), note: null }];
const page = (id: string) => ({
  items: [musicTrack(id)],
  nextCursor: null,
  total: 1,
  discardedCount: 0,
});

describe('来源包答复的缓存', () => {
  it('公共推荐有效期内不问来源包，重开后照样答；过了有效期再取；只取到一部分的只留五分钟', async () => {
    const { clock, open, cache } = await setup();
    const load = vi.fn(() => Promise.resolve(playlists('1')));
    await cache.discover('wy', { kind: 'playlists' }, signal(), load);
    cache.close();
    OPEN.splice(OPEN.indexOf(cache), 1);
    const reopened = open();
    clock.now += 23 * HOUR;
    expect(await reopened.discover('wy', { kind: 'playlists' }, signal(), load)).toMatchObject([
      { title: '歌单 1' },
    ]);
    expect(load).toHaveBeenCalledTimes(1);
    clock.now += 2 * HOUR;
    await reopened.discover('wy', { kind: 'playlists' }, signal(), load);
    expect(load).toHaveBeenCalledTimes(2);

    const partial = vi.fn(() => Promise.resolve(markPartial([musicAlbum('2')])));
    const albums = { kind: 'new-albums', area: 'all' } as const;
    await reopened.discover('wy', albums, signal(), partial);
    clock.now += 4 * 60_000;
    await reopened.discover('wy', albums, signal(), partial);
    expect(partial).toHaveBeenCalledTimes(1);
    clock.now += 2 * 60_000;
    await reopened.discover('wy', albums, signal(), partial);
    expect(partial).toHaveBeenCalledTimes(2);
  });

  it('曲目资料存一天，有一项没取到的只留五分钟', async () => {
    const { clock, cache } = await setup();
    const song = { platform: 'wy', id: '7' } as const;
    const load = vi.fn(() => Promise.resolve({ likes: 1, comments: 2, staff: [] }));
    await cache.facts(song, signal(), load);
    clock.now += 23 * HOUR;
    expect(await cache.facts(song, signal(), load)).toEqual({ likes: 1, comments: 2, staff: [] });
    expect(load).toHaveBeenCalledTimes(1);
    clock.now += 2 * HOUR;
    const partial = vi.fn(() => Promise.resolve({ likes: 1, comments: null, staff: null }));
    await cache.facts(song, signal(), partial);
    clock.now += 6 * 60_000;
    await cache.facts(song, signal(), partial);
    expect(partial).toHaveBeenCalledTimes(2);
  });

  it('平台没有的资料不算没取到，照样存一天', async () => {
    const { clock, cache } = await setup();
    const song = { platform: 'am', id: '7' } as const;
    const load = vi.fn(() => Promise.resolve({ staff: [] }));
    await cache.facts(song, signal(), load);
    clock.now += 23 * HOUR;
    expect(await cache.facts(song, signal(), load)).toEqual({ staff: [] });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('各档规格没取到的介绍只留五分钟', async () => {
    const { clock, cache } = await setup();
    const song = { platform: 'am', id: '7' } as const;
    const load = vi.fn(() => Promise.resolve({ genres: [], specs: null }));
    await cache.about(song, signal(), load);
    clock.now += 6 * 60_000;
    await cache.about(song, signal(), load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('曲目介绍存一天；旧版本号存档不命中，重新取新字段', async () => {
    const { clock, path, cache } = await setup();
    const db = new DatabaseSync(path);
    try {
      db.prepare(
        'INSERT INTO answers (key, platform, data, until, used) VALUES (?, ?, ?, ?, ?)',
      ).run(
        JSON.stringify(['about', 3, 'am', '7']),
        'am',
        JSON.stringify({ genres: ['旧流派'], release: { label: '旧厂牌' } }),
        clock.now + 24 * HOUR,
        clock.now,
      );
    } finally {
      db.close();
    }
    const fresh = vi.fn(() =>
      Promise.resolve({
        genres: ['流行'],
        release: { label: '新厂牌', albumArtists: ['专辑艺人'] },
      }),
    );
    expect(await cache.about({ platform: 'am', id: '7' }, signal(), fresh)).toMatchObject({
      genres: ['流行'],
      release: { label: '新厂牌', albumArtists: ['专辑艺人'] },
    });
    expect(fresh).toHaveBeenCalledTimes(1);

    const load = vi.fn(() => Promise.resolve({ genres: ['民谣'], similar: [] }));
    const song = { platform: 'wy', id: '7' } as const;
    await cache.about(song, signal(), load);
    clock.now += 23 * HOUR;
    expect(await cache.about(song, signal(), load)).toMatchObject({ genres: ['民谣'], tags: [] });
    expect(load).toHaveBeenCalledTimes(1);
    clock.now += 2 * HOUR;
    await cache.about(song, signal(), load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('同一个键同时只取一次；请求方撤销只让它自己返回，取到的照样存下；失败不留', async () => {
    const { cache } = await setup();
    let finish: (value: unknown) => void = () => {};
    const load = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    const controller = new AbortController();
    const first = cache.discover('wy', { kind: 'playlists' }, controller.signal, load);
    const second = cache.discover('wy', { kind: 'playlists' }, signal(), load);
    controller.abort();
    await expect(first).rejects.toMatchObject({ code: 'cancelled' });
    finish(playlists('1'));
    expect(await second).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);

    const failing = vi.fn(() => Promise.reject(new Error('timeout')));
    await expect(cache.discover('tx', { kind: 'playlists' }, signal(), failing)).rejects.toThrow();
    await expect(cache.discover('tx', { kind: 'playlists' }, signal(), failing)).rejects.toThrow();
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('雷达按账号存到下一个 6:00，换了账号重取；其余个人推荐与没有账号时每次都问', async () => {
    const { clock, cache } = await setup();
    const load = vi.fn(() => Promise.resolve(radars('1')));
    await cache.personal('wy', '听众', 'radar', signal(), load);
    clock.now += 59 * 60_000;
    await cache.personal('wy', '听众', 'radar', signal(), load);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.personal('wy', '另一位', 'radar', signal(), load);
    expect(load).toHaveBeenCalledTimes(2);
    clock.now += 2 * 60_000;
    await cache.personal('wy', '听众', 'radar', signal(), load);
    expect(load).toHaveBeenCalledTimes(3);
    await cache.personal('wy', null, 'radar', signal(), load);
    expect(load).toHaveBeenCalledTimes(4);

    const recent = vi.fn(() => Promise.resolve([]));
    await cache.personal('wy', '听众', 'recent', signal(), recent);
    await cache.personal('wy', '听众', 'recent', signal(), recent);
    expect(recent).toHaveBeenCalledTimes(2);

    const radio = vi.fn(() => Promise.resolve([]));
    await cache.personal('wy', '听众', 'radio', signal(), radio);
    await cache.personal('wy', '听众', 'radio', signal(), radio);
    expect(radio).toHaveBeenCalledTimes(2);
  });

  it('分组推荐与推荐专辑不按天存，平台当天改了内容下次就能取到', async () => {
    const { cache } = await setup();
    for (const kind of ['shelves', 'album-picks'] as const) {
      const load = vi.fn(() => Promise.resolve([]));
      await cache.personal('am', '听众', kind, signal(), load);
      await cache.personal('am', '听众', kind, signal(), load);
      expect(load).toHaveBeenCalledTimes(2);
    }
  });

  it('搜索五分钟内不再问；满 50 条丢掉最早的；按平台删时搜索也清掉', async () => {
    const { clock, cache } = await setup();
    const load = vi.fn((query: string) => Promise.resolve(page(query)));
    const search = (query: string) =>
      cache.search({ platform: 'wy', kind: 'track', query, cursor: null }, () => load(query));
    await search('a');
    clock.now += 4 * 60_000;
    expect((await search('a')).items[0]?.ref.id).toBe('a');
    expect(load).toHaveBeenCalledTimes(1);
    for (let at = 0; at < 50; at += 1) await search(`q${String(at)}`);
    await search('a');
    expect(load).toHaveBeenCalledTimes(52);
    cache.remove(['tx']);
    await search('q49');
    expect(load).toHaveBeenCalledTimes(53);
  });
});
