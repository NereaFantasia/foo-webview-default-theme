import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { albumKeyOf } from '../../../../src/host/libraryContract.ts';
import { briefNoticeAtom } from '../../../../src/kit/briefNotice.ts';
import type { AlbumField, FieldProposal } from '../../../../src/library/album-info/albumFields.ts';
import { startAlbumBatch } from '../../../../src/library/album-info/albumBatch.ts';
import {
  lookupRecords,
  lookupRows,
  readLookupRecord,
  writeLookupRecord,
  type LookupRecord,
} from '../../../../src/library/album-info/albumLookups.ts';
import { startAlbums } from '../../../../src/library/albums.ts';
import { createMusicbrainzClient } from '../../../../src/library/biography/identity/musicbrainzApi.ts';
import { BackendRequestError } from '../../../../src/server/backendConnection.ts';
import { startMusicClient } from '../../../../src/playback/musicClient.ts';
import type { MusicStatusRead } from '../../../../src/playback/musicStatus.ts';
import { startTagEdits } from '../../../../src/track/tagEdits.ts';
import { albumsAnswer, libraryAnswers } from '../../../fixtures/albumLibrary.ts';
import { ableSources, pageOf } from '../../../fixtures/elsewhere.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { albumRow, albumTrackRow } from '../../../fixtures/libraryRows.ts';
import {
  musicAlbum,
  musicAlbumAbout,
  musicStatusRead,
  musicTrack,
} from '../../../fixtures/music.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

type Tags = Record<string, string | string[]>;
const TITLES = ['One', 'Two', 'Three'];
/** 标签名与查询里的写法对应 */
const FIELDS = { DATE: 'year', GENRE: 'genre', LABEL: 'label' } as const;

interface Release {
  readonly date: string;
  readonly catalog: string;
  /** 有一首的曲名对不上 */
  readonly partly?: boolean;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/**
 * 一个小媒体库：每张三首，标签放在内存里，专辑清单与「没有这个字段」的查询都由它算出。
 * `releases` 是 MusicBrainz 收录的专辑
 */
async function setup(
  albums: Readonly<Record<string, Tags>>,
  releases: Readonly<Record<string, Release>>,
  options: {
    readonly platform?: boolean;
    /** 页面还没打开过时，从菜单点名要查的专辑 */
    readonly first?: string;
    readonly saved?: ReadonlyMap<string, LookupRecord>;
  } = {},
) {
  const names = Object.keys(albums);
  const rows: LibraryTrack[] = names.flatMap((name) =>
    TITLES.map((title, at) =>
      albumTrackRow(name, 'FELT', `${name} ${title}`, { trackNumber: at + 1, duration: 200 }),
    ),
  );
  const files = new Map<string, Tags>(rows.map((row) => [row.path, { ...albums[row.album] }]));
  const has = (row: LibraryTrack, name: string) => !!files.get(row.path)?.[name];
  const listed = () =>
    names.map((name) => {
      const own = files.get(rows.find((row) => row.album === name)!.path)!;
      const fields = Object.entries(FIELDS).map(([tag, key]) => [key, String(own[tag] ?? '')]);
      return albumRow(name, 'FELT', {
        trackCount: 3,
        duration: 600,
        ...(Object.fromEntries(fields) as object),
      });
    });
  const host = installFakeHost({ answers: libraryAnswers(listed()) });
  const list = () => host.answer('library.getAlbums', albumsAnswer(listed()));
  host.answer('library.query', (params) => {
    const wanted = [...String(params['query']).matchAll(/"([^"]+)" PRESENT/g)].map(
      ([, name]) => name!,
    );
    const tracks = rows.filter((row) => wanted.every((name) => !has(row, name)));
    return { success: true, tracks, items: tracks, total: tracks.length };
  });
  host.answer('library.getAlbumTracks', (params) => {
    const tracks = rows.filter((row) => row.album === params['album']);
    return {
      success: true,
      album: String(params['album']),
      albumArtist: 'FELT',
      tracks,
      items: tracks,
      total: tracks.length,
    };
  });
  const reads: string[] = [];
  host.answer('metadata.readRaw', (params) => {
    const path = String(params['path']);
    reads.push(path);
    return {
      success: true,
      path: '',
      source: 'file',
      tags: files.get(path) ?? {},
      info: { duration: 1, bitrate: 1, sampleRate: 44100, channels: 2, codec: 'FLAC' },
    };
  });
  const refuse = new Set<string>();
  host.answer('metadata.write', (params) => {
    const path = String(params['path']);
    if (refuse.has(path)) return hostFailure('OPERATION_FAILED');
    const next = { ...files.get(path) };
    for (const [name, value] of Object.entries(Object(params['tags']) as Record<string, unknown>)) {
      if (Array.isArray(value)) next[name] = value.map(String);
      else delete next[name];
    }
    files.set(path, next);
    queueMicrotask(() =>
      host.emit('metadata:writeComplete', {
        operation: 'write',
        path,
        subsong: 0,
        code: 0,
        success: true,
        status: 'success',
      }),
    );
    return { success: true, path, note: '', dispatched: true };
  });
  let online = true;
  const asked: string[] = [];
  host.answer('http.get', (params) => {
    if (!online) return hostFailure('NETWORK_ERROR');
    const url = new URL(String(params['url']));
    const id = /\/release\/(.+)$/.exec(url.pathname)?.[1];
    const raw = (name: string) => ({
      id: encodeURIComponent(name),
      title: name,
      'artist-credit': [{ name: 'FELT' }],
      date: releases[name]!.date,
      'track-count': 3,
      'label-info': [{ 'catalog-number': releases[name]!.catalog, label: { name: 'FELT' } }],
      media: [
        {
          position: 1,
          tracks: TITLES.map((title, at) => ({
            title: releases[name]!.partly && at === 0 ? 'Else' : `${name} ${title}`,
            position: at + 1,
            length: 200_000,
          })),
        },
      ],
    });
    const query = url.searchParams.get('query') ?? '';
    if (!id) asked.push(query);
    const body = id
      ? raw(decodeURIComponent(id))
      : {
          releases: Object.keys(releases)
            .filter((name) => query.startsWith(name))
            .map(raw),
        };
    return {
      success: true,
      status: 200,
      headers: {},
      body: JSON.stringify(body),
      responseType: 'text',
    };
  });
  let failing: string | null = null;
  const client = startMusicClient({
    request: async (path, body) => {
      if (failing)
        throw new BackendRequestError(502, {
          protocol: 1,
          success: false,
          error: { code: failing, message: '失败' },
        });
      const data = (value: unknown) => ({ protocol: 1, success: true, data: value });
      if (path === '/music/search') {
        const query = String(Reflect.get(Object(body), 'query'));
        const found = names.filter((name) => query.startsWith(name));
        return data(
          pageOf(
            found.map((name) =>
              musicAlbum(name, { title: name, releaseDate: '2010-09-19', trackCount: 3 }),
            ),
          ),
        );
      }
      if (path === '/music/list') {
        const ref: unknown = Reflect.get(Object(body), 'ref');
        const name = String(Reflect.get(Object(ref), 'id'));
        return data({
          ...pageOf(
            TITLES.map((title, at) =>
              musicTrack(`${name}${at}`, { title: `${name} ${title}`, durationMs: 200_000 }),
            ),
          ),
          owner: musicAlbum(name, { title: name, releaseDate: '2010-09-19', trackCount: 3 }),
          about: musicAlbumAbout(),
        });
      }
      return data({
        genres: ['同人作品'],
        language: null,
        bpm: null,
        tags: [],
        screen: [],
        awards: [],
        similar: [],
        playlists: [],
      });
    },
  });
  const store = createStore();
  const library = startAlbums(store, host.fb);
  const tags = startTagEdits(store, host.fb);
  const archive = new Map(options.saved);
  const saved = atom<{
    readonly key: string;
    readonly fields: readonly FieldProposal[];
    readonly undone: boolean;
  } | null>(null);
  const navigate = vi.fn();
  const cleared = atom(0);
  const status = atom<MusicStatusRead>(musicStatusRead(options.platform ? ableSources('wy') : []));
  const service = startAlbumBatch(
    store,
    {
      history: { navigate },
      client,
      status: {
        state: status,
        refresh: () => {},
        reconnect: () => Promise.resolve(),
      },
      musicbrainz: createMusicbrainzClient(host.fb, Date.now, () => Promise.resolve()),
      tags,
      single: { genres: atom(new Map<string, string>()), saved },
      archive: {
        cleared,
        load: () => Promise.resolve(lookupRows(archive)),
        save: (rows) => {
          for (const { key, data } of rows)
            if (data === null) archive.delete(String(JSON.parse(key)));
            else
              for (const [name, record] of lookupRecords([{ key, data }]))
                archive.set(name, record);
          return Promise.resolve();
        },
      },
      port: atom<number | null>(1),
    },
    host.fb,
  );
  onTestFinished(() => {
    service.dispose();
    tags.dispose();
    library.dispose();
  });
  await vi.advanceTimersByTimeAsync(0);
  await library.ready;
  if (options.first) service.open([albumRow(options.first, 'FELT')]);
  const release = service.want();
  await vi.advanceTimersByTimeAsync(options.first ? 5000 : 10);
  const state = () => store.get(service.state);
  return {
    service,
    store,
    host,
    files,
    rows,
    refuse,
    reads,
    asked,
    archive,
    navigate,
    /** 核对对话框写入或撤销了一张 */
    reviewed: (
      name: string,
      fields: Readonly<Partial<Record<AlbumField, string>>>,
      undone = false,
    ) =>
      store.set(saved, {
        key: keyOf(name),
        fields: Object.entries(fields).map(([field, text]) => ({
          field: field as AlbumField,
          text,
          origin: null,
          now: null,
          on: true,
          perTrack: null,
        })),
        undone,
      }),
    release,
    state,
    clearRecords: () => store.set(cleared, 1),
    failWith: (code: string | null) => (failing = code),
    statusChanged: () => store.set(status, (read) => ({ ...read })),
    offline: (value: boolean) => (online = !value),
    wait: (ms: number) => vi.advanceTimersByTimeAsync(ms),
    /** 媒体库报告有变动，清单与索引随之重读 */
    async refresh() {
      list();
      host.emit('library:initialized', { timestamp: 1 });
      await vi.advanceTimersByTimeAsync(10_000);
    },
    async lookUp() {
      service.start();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(state().run).toBe('idle');
    },
    /** 各组里的专辑名 */
    groups: () => {
      const all: Record<string, string[]> = {};
      for (const { group, album } of state().items) (all[group] ??= []).push(album.name);
      return all;
    },
    item: (name: string) => state().items.find(({ album }) => album.name === name)!,
    file: (name: string, at = 0) =>
      files.get(rows.filter(({ album }) => album === name)[at]!.path)!,
  };
}

const FULL = { DATE: '2010', GENRE: 'Game', LABEL: 'FELT', CATALOGNUMBER: 'X-01' };
const keyOf = (name: string) => albumKeyOf(albumRow(name, 'FELT'));

describe('列哪些专辑', () => {
  it('四项都有的不列；查找之前不读文件，也不联网', async () => {
    const env = await setup({ Alpha: FULL, Beta: { ...FULL, LABEL: '' }, Gamma: {} }, {});
    expect(env.state().phase).toBe('ready');
    expect(env.groups()).toEqual({ waiting: ['Beta', 'Gamma'] });
    expect(env.item('Beta').gaps).toEqual({ label: 'all' });
    expect([env.reads, env.asked]).toEqual([[], []]);
  });

  it('按结果分组；与现有值不同的不列，只有它时算没有新信息', async () => {
    const env = await setup(
      {
        Alpha: { GENRE: 'Game' },
        Beta: { ...FULL, DATE: '1999', CATALOGNUMBER: '' },
        Gamma: {},
        Delta: { ...FULL, CATALOGNUMBER: '' },
      },
      {
        Alpha: { date: '2010-09-19', catalog: 'FELT-001' },
        Beta: { date: '2010-09-19', catalog: '[none]' },
        Delta: { date: '2010', catalog: 'D-01', partly: true },
      },
    );
    await env.lookUp();
    expect(env.groups()).toEqual({
      ready: ['Alpha'],
      done: ['Beta'],
      none: ['Gamma'],
      confirm: ['Delta'],
    });
    expect(env.item('Beta').outcome).toBe('checked');
    expect(env.item('Alpha').on).toBe(true);
    expect(env.item('Alpha').proposals.map(({ field, text, on }) => [field, text, on])).toEqual([
      ['date', '2010-09-19', true],
      ['label', 'FELT', true],
      ['catalog', 'FELT-001', true],
    ]);
    expect(env.reads).toEqual([]);
  });

  it('「补全内容」里去掉的字段不算缺，也不写；至少留一项', async () => {
    const env = await setup(
      { Alpha: { GENRE: 'Game' }, Beta: { ...FULL, CATALOGNUMBER: '' } },
      { Alpha: { date: '2010-09-19', catalog: 'FELT-001' } },
    );
    env.service.setFields(['date', 'label']);
    expect(env.groups()).toEqual({ waiting: ['Alpha'] });
    await env.lookUp();
    await env.service.write();
    expect(env.file('Alpha')).toEqual({ GENRE: 'Game', DATE: ['2010-09-19'], LABEL: ['FELT'] });
    env.service.setFields([]);
    expect(env.state().fields).toEqual(['date', 'label']);
  });
});

describe('查过的不再查', () => {
  it('没有可补的归到已处理；记录存下来，下次打开不再联网', async () => {
    const albums = { Alpha: { ...FULL, CATALOGNUMBER: '' } };
    const releases = { Alpha: { date: '2010', catalog: '[none]' } };
    const env = await setup(albums, releases);
    await env.lookUp();
    expect(env.item('Alpha')).toMatchObject({ group: 'done', outcome: 'checked' });
    const again = await setup(albums, releases, { saved: env.archive });
    expect(again.item('Alpha')).toMatchObject({ group: 'done', outcome: 'checked' });
    again.service.start();
    await again.wait(5000);
    expect(again.asked).toEqual([]);
  });

  it('来源连不上不算查过，下次接着查', async () => {
    const env = await setup({ Alpha: {} }, { Alpha: { date: '2010', catalog: 'A-01' } });
    env.offline(true);
    await env.lookUp();
    expect(env.groups()).toEqual({ waiting: ['Alpha'] });
    env.offline(false);
    await env.lookUp();
    expect(env.groups()).toEqual({ ready: ['Alpha'] });
  });

  it('曲数变了，以前的记录作废', async () => {
    const old: LookupRecord = { stamp: '9|1800', asked: ['mb'], found: [], ignored: false };
    const env = await setup({ Alpha: {} }, {}, { saved: new Map([[keyOf('Alpha'), old]]) });
    expect(env.groups()).toEqual({ waiting: ['Alpha'] });
  });

  it('忽略的归到已处理，不再查；取消后重新列出', async () => {
    const env = await setup({ Alpha: {} }, { Alpha: { date: '2010', catalog: 'A-01' } });
    env.service.ignore([keyOf('Alpha')], true);
    expect(env.item('Alpha')).toMatchObject({ group: 'done', outcome: 'ignored' });
    await env.lookUp();
    expect(env.asked).toEqual([]);
    env.service.ignore([keyOf('Alpha')], false);
    expect(env.groups()).toEqual({ waiting: ['Alpha'] });
    // 在设置里清掉查找记录，忽略的标记一并清掉
    env.service.ignore([keyOf('Alpha')], true);
    env.clearRecords();
    expect(env.groups()).toEqual({ waiting: ['Alpha'] });
  });
});

describe('查找', () => {
  it('两个来源的内容合在一张上；离开页面照常查完，再出一条提示', async () => {
    const env = await setup(
      { Alpha: {} },
      { Alpha: { date: '2010-09-19', catalog: 'FELT-001' } },
      { platform: true },
    );
    env.release();
    await env.lookUp();
    expect(env.item('Alpha').proposals.map(({ field, origin }) => [field, origin])).toEqual([
      ['date', 'mb'],
      ['genre', 'wy'],
      ['label', 'mb'],
      ['catalog', 'mb'],
    ]);
    expect(env.store.get(briefNoticeAtom)).toMatchObject({
      text: 'albumBatch.finished',
      params: { count: 1 },
    });
  });

  it('暂停后不再问新的，继续时接着查', async () => {
    const releases = Object.fromEntries(
      ['Alpha', 'Beta', 'Gamma'].map((name) => [name, { date: '2010', catalog: 'A-01' }]),
    );
    const env = await setup({ Alpha: {}, Beta: {}, Gamma: {} }, releases);
    env.service.start();
    env.service.pause();
    await env.wait(5000);
    expect(env.state()).toMatchObject({ run: 'paused', progress: { done: 1, total: 3 } });
    await env.lookUp();
    expect(env.groups()).toEqual({ ready: ['Alpha', 'Beta', 'Gamma'] });
  });

  it('连着几次连不上就歇一会儿，几次之后停下这个来源；重试时接着查', async () => {
    const names = Array.from({ length: 30 }, (_, at) => `Album${String(at).padStart(2, '0')}`);
    const env = await setup(
      Object.fromEntries(names.map((name) => [name, {}])),
      Object.fromEntries(names.map((name) => [name, { date: '2010', catalog: 'A-01' }])),
    );
    env.offline(true);
    env.service.start();
    await env.wait(10 * 60_000);
    expect(env.state().run).toBe('idle');
    expect(env.state().stopped.get('mb')).toBe('offline');
    env.offline(false);
    env.service.resume('mb');
    await env.wait(60_000);
    expect(env.groups()['ready']).toHaveLength(30);
  });

  it('要登录的来源停下并提示，其余照常；账号有变动后接着查', async () => {
    const env = await setup(
      { Alpha: {} },
      { Alpha: { date: '2010', catalog: 'A-01' } },
      { platform: true },
    );
    env.failWith('authentication');
    await env.lookUp();
    expect(env.state().stopped).toEqual(new Map([['wy', 'sign-in']]));
    expect(env.item('Alpha').left).toEqual(['wy']);
    env.failWith(null);
    env.statusChanged();
    expect(env.state().stopped.size).toBe(0);
    await env.lookUp();
    expect(env.item('Alpha').proposals.map(({ field }) => field)).toContain('genre');
  });

  it('点名的专辑先查，忽略过的也重新查', async () => {
    const env = await setup(
      { Alpha: {}, Beta: {} },
      { Beta: { date: '2010', catalog: 'B-01' } },
      {
        saved: new Map([
          [keyOf('Beta'), { stamp: '3|600', asked: ['mb'], found: [], ignored: true } as const],
        ]),
      },
    );
    env.service.open([env.item('Beta').album]);
    await env.wait(5000);
    expect(env.navigate).toHaveBeenCalledWith({ id: 'albumBatch' });
    expect(env.asked[0]).toMatch(/^Beta/);
    expect(env.item('Beta').group).toBe('ready');
    expect(env.state().items.map(({ album }) => album.name)).toEqual(['Beta', 'Alpha']);
  });
});

it('页面还没打开过就从菜单点名：以前忽略的标记不会随旧记录回来', async () => {
  const old: LookupRecord = { stamp: '3|600', asked: ['mb'], found: [], ignored: true };
  const env = await setup(
    { Alpha: {} },
    { Alpha: { date: '2010', catalog: 'A-01' } },
    { saved: new Map([[keyOf('Alpha'), old]]), first: 'Alpha' },
  );
  expect(env.item('Alpha').group).toBe('ready');
});

describe('写入', () => {
  const albums = { Alpha: { GENRE: 'Game' }, Beta: {} };
  const releases = {
    Alpha: { date: '2010-09-19', catalog: 'FELT-001' },
    Beta: { date: '2011-01-01', catalog: 'FELT-002' },
  };

  it('只写勾选的专辑；写完归到已处理，媒体库更新后仍在原处；撤销恢复原样', async () => {
    const env = await setup(albums, releases);
    await env.lookUp();
    const before = structuredClone([...env.files]);
    env.service.toggle([keyOf('Beta')], false);
    await env.service.write();
    expect(env.file('Alpha', 2)).toEqual({
      GENRE: 'Game',
      DATE: ['2010-09-19'],
      LABEL: ['FELT'],
      CATALOGNUMBER: ['FELT-001'],
    });
    expect(env.file('Beta')).toEqual({});
    expect(env.state().result).toEqual({ kind: 'write', albums: 1, files: 3, failures: null });
    await env.refresh();
    expect([...env.item('Alpha').written]).toEqual([
      ['date', '2010-09-19'],
      ['label', 'FELT'],
      ['catalog', 'FELT-001'],
    ]);
    expect(env.state().items.map(({ album }) => album.name)).toEqual(['Alpha', 'Beta']);
    expect(env.item('Alpha')).toMatchObject({ group: 'done', outcome: 'written', gaps: {} });
    await env.service.undo();
    expect([...env.files]).toEqual(before);
    await env.refresh();
    expect(env.groups()).toEqual({ ready: ['Alpha', 'Beta'] });
  });

  it('在对话框里写入后归到已处理，剩下的不再要求核对；撤销后重新列出', async () => {
    const env = await setup(
      { Delta: { GENRE: 'Game' } },
      { Delta: { date: '2010', catalog: 'D-01', partly: true } },
    );
    await env.lookUp();
    expect(env.groups()).toEqual({ confirm: ['Delta'] });
    env.reviewed('Delta', { label: 'FELT' });
    expect(env.item('Delta')).toMatchObject({ group: 'done', outcome: 'written' });
    env.reviewed('Delta', { label: 'FELT' }, true);
    expect(env.item('Delta').group).toBe('confirm');
  });

  it('页面上空着、文件里却已有别的值的字段不写', async () => {
    const env = await setup({ Alpha: { GENRE: 'Game' } }, releases);
    await env.lookUp();
    for (const row of env.rows) env.files.set(row.path, { GENRE: 'Game', LABEL: 'Other' });
    await env.service.write();
    expect(env.file('Alpha')).toMatchObject({ LABEL: 'Other', CATALOGNUMBER: ['FELT-001'] });
  });

  it('宿主拒绝写入的 WAV 专辑报出文件，不再列为可写入', async () => {
    const env = await setup({ Alpha: { GENRE: 'Game' } }, releases);
    await env.lookUp();
    env.host.answer('metadata.write', {
      ...hostFailure('NOT_SUPPORTED'),
      details: { reason: 'wavInfoNonAscii', field: 'TITLE' },
    });
    await env.service.write();
    expect(env.state().result?.failures).toEqual({
      count: 3,
      paths: env.rows.map(({ path }) => path),
      reason: 'ascii',
    });
    expect(env.item('Alpha')).toMatchObject({ group: 'done', outcome: 'wav', on: false });
  });

  it('有文件写不进去时报出数量，这一张仍列着，再写只写剩下的', async () => {
    const env = await setup({ Alpha: { GENRE: 'Game' } }, releases);
    await env.lookUp();
    env.refuse.add(env.rows[1]!.path);
    await env.service.write();
    expect(env.state().result).toMatchObject({
      files: 2,
      failures: { count: 1, reason: 'failed' },
    });
    expect(env.item('Alpha').group).toBe('ready');
    env.refuse.clear();
    await env.service.write();
    expect(env.state().result).toMatchObject({ files: 1, failures: null });
    expect(env.file('Alpha', 1)).toMatchObject({ CATALOGNUMBER: ['FELT-001'] });
  });
});

it('查找记录的内容不合格或版本不同时当作没查过', () => {
  const record: LookupRecord = { stamp: '3|600', asked: ['mb'], found: [], ignored: true };
  expect(readLookupRecord(writeLookupRecord(record))).toEqual(record);
  expect(readLookupRecord('{')).toBeNull();
  expect(readLookupRecord(JSON.stringify({ v: 0, ...record }))).toBeNull();
  expect(readLookupRecord(JSON.stringify({ v: 1, ...record, found: [{}] }))).toBeNull();
});
