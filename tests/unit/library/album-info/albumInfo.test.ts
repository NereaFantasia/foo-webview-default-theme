import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { albumKeyOf } from '../../../../src/host/libraryContract.ts';
import {
  matchOf,
  proposalsOf,
  startAlbumInfo,
  writePlan,
} from '../../../../src/library/album-info/albumInfo.ts';
import { briefNoticeAtom } from '../../../../src/kit/briefNotice.ts';
import { startAlbums } from '../../../../src/library/albums.ts';
import { createMusicbrainzClient } from '../../../../src/library/biography/identity/musicbrainzApi.ts';
import type { MusicStatusRead } from '../../../../src/playback/musicStatus.ts';
import { BackendRequestError } from '../../../../src/server/backendConnection.ts';
import { startMusicClient } from '../../../../src/playback/musicClient.ts';
import { startTagEdits } from '../../../../src/track/tagEdits.ts';
import { libraryAnswers } from '../../../fixtures/albumLibrary.ts';
import { ableSources, pageOf } from '../../../fixtures/elsewhere.ts';
import { hostFailure, isRecord } from '../../../fixtures/hostAnswers.ts';
import { albumRow, albumTrackRow } from '../../../fixtures/libraryRows.ts';
import {
  musicAlbum,
  musicAlbumAbout,
  musicStatusRead,
  musicTrack,
} from '../../../fixtures/music.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const ALBUM = albumRow('Milky Wink', 'FELT');
const KEY = albumKeyOf(ALBUM);
const TITLES = ['Sky Gate', 'Comes around', 'All This Time'];
const TRACKS: LibraryTrack[] = TITLES.map((title, at) =>
  albumTrackRow('Milky Wink', 'FELT', title, { trackNumber: at + 1, duration: 200 }),
);
type Tags = Record<string, string | string[]>;

const RELEASE = {
  id: '2065d3a8-4062-4c55-b830-c4126f3f3cac',
  title: 'Milky Wink',
  'artist-credit': [{ name: 'FELT' }],
  date: '2010-09-19',
  'track-count': 3,
  'label-info': [{ 'catalog-number': 'FELT-001', label: { name: 'FELT' } }],
  media: [
    {
      position: 1,
      tracks: TITLES.map((title, at) => ({ title, position: at + 1, length: 200_000 })),
    },
  ],
};

/** 每个文件的标签放在内存里，写入照宿主的规则改它；`refuse` 里的文件答失败 */
async function setup(platforms: 'none' | 'wy' = 'wy') {
  const host = installFakeHost({ answers: libraryAnswers([ALBUM]) });
  host.answer('library.getAlbumTracks', {
    success: true,
    album: 'Milky Wink',
    albumArtist: 'FELT',
    tracks: TRACKS,
    items: TRACKS,
    total: TRACKS.length,
  });
  const files = new Map<string, Tags>(
    TRACKS.map((track, at) => [
      track.path,
      { TITLE: track.title, TRACKNUMBER: String(at + 1), 'ALBUM ARTIST': 'FELT', GENRE: 'Game' },
    ]),
  );
  const refuse = new Set<string>();
  host.answer('metadata.readRaw', (params) => {
    const tags = files.get(String(params['path']));
    return tags
      ? {
          success: true,
          path: '',
          source: 'file',
          tags,
          info: { duration: 1, bitrate: 1, sampleRate: 44100, channels: 2, codec: 'FLAC' },
        }
      : hostFailure('NOT_FOUND');
  });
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
  let mb: () => unknown = () => ({ releases: [RELEASE] });
  let queries: string[] = [];
  host.answer('http.get', (params) => {
    const url = String(params['url']);
    queries.push(new URL(url).searchParams.get('query') ?? '');
    const body = url.includes(`/release/${RELEASE.id}`) ? RELEASE : mb();
    if (!isRecord(body)) return hostFailure('NETWORK_ERROR');
    return {
      success: true,
      status: 200,
      headers: {},
      body: JSON.stringify(body),
      responseType: 'text',
    };
  });
  const online = musicAlbum('7', { title: 'Milky Wink', releaseDate: '2010-09-19', trackCount: 3 });
  let failing: string | null = null;
  const client = startMusicClient({
    request: async (path) => {
      if (failing)
        throw new BackendRequestError(502, {
          protocol: 1,
          success: false,
          error: { code: failing, message: '失败' },
        });
      if (path === '/music/search') return { protocol: 1, success: true, data: pageOf([online]) };
      if (path === '/music/list')
        return {
          protocol: 1,
          success: true,
          data: {
            ...pageOf(
              TITLES.map((title, at) => musicTrack(String(at + 1), { title, durationMs: 200_000 })),
            ),
            owner: online,
            about: musicAlbumAbout(),
          },
        };
      return {
        protocol: 1,
        success: true,
        data: {
          genres: ['同人作品'],
          language: null,
          bpm: null,
          tags: [],
          screen: [],
          awards: [],
          similar: [],
          playlists: [],
        },
      };
    },
  });
  const store = createStore();
  const albums = startAlbums(store, host.fb);
  const tags = startTagEdits(store, host.fb);
  const state = atom<MusicStatusRead>(musicStatusRead(platforms === 'wy' ? ableSources('wy') : []));
  const service = startAlbumInfo(
    store,
    {
      client,
      status: { state, refresh: () => {}, reconnect: () => Promise.resolve() },
      musicbrainz: createMusicbrainzClient(host.fb, Date.now, () => Promise.resolve()),
      tags,
      openAccounts: vi.fn(),
    },
    host.fb,
  );
  onTestFinished(() => {
    service.dispose();
    tags.dispose();
    albums.dispose();
  });
  await albums.ready;
  const info = () => store.get(service.infos).get(KEY)!;
  const phases = () => Object.values(info().sources).map(({ phase }) => phase);
  return {
    service,
    store,
    state,
    files,
    refuse,
    info,
    phases,
    failWith: (code: string | null) => (failing = code),
    answerMusicbrainz(next: () => unknown, asked: string[] = []) {
      mb = next;
      queries = asked;
    },
    settled: () => vi.waitFor(() => expect(phases()).not.toContain('searching')),
    proposals: () => proposalsOf(info(), new Map()).map(({ field, text, on }) => [field, text, on]),
    notice: () => store.get(briefNoticeAtom),
    review: () => store.get(service.review),
    file: (at: number) => files.get(TRACKS[at]!.path)!,
  };
}

describe('补全一张专辑', () => {
  it('打开后读标签、向各来源查找，合成一份建议', async () => {
    const env = await setup();
    env.service.want(KEY);
    await env.settled();
    expect(env.phases()).toEqual(['matched', 'matched', 'not-installed']);
    expect(env.proposals()).toEqual([
      ['date', '2010-09-19', true],
      ['genre', 'Doujin', false],
      ['label', 'FELT', true],
      ['catalog', 'FELT-001', true],
    ]);
  });

  it('写入勾选的字段，原有的标签不动；撤销后恢复原样，勾选还在', async () => {
    const env = await setup();
    env.service.want(KEY);
    await env.settled();
    const before = structuredClone([...env.files]);
    env.service.edit(KEY, 'label', { on: false });
    await env.service.write(KEY);
    expect(env.file(0)).toEqual({
      TITLE: 'Sky Gate',
      TRACKNUMBER: '1',
      'ALBUM ARTIST': 'FELT',
      GENRE: 'Game',
      DATE: ['2010-09-19'],
      CATALOGNUMBER: ['FELT-001'],
    });
    expect(env.info().written).toMatchObject({ files: 3 });
    expect(env.proposals()).toEqual([
      ['genre', 'Doujin', false],
      ['label', 'FELT', false],
    ]);
    await env.service.undo(KEY);
    expect([...env.files]).toEqual(before);
    expect(env.info()).toMatchObject({ written: null, failures: null, job: null });
    expect(env.proposals()).toEqual([
      ['date', '2010-09-19', true],
      ['genre', 'Doujin', false],
      ['label', 'FELT', false],
      ['catalog', 'FELT-001', true],
    ]);
  });

  it('有文件写不进去时报出数量；再写一次只写剩下的，撤销仍包括先前写成的', async () => {
    const env = await setup();
    env.service.want(KEY);
    await env.settled();
    const stuck = TRACKS[1]!.path;
    env.refuse.add(stuck);
    await env.service.write(KEY);
    expect(env.info().failures).toEqual({
      kind: 'write',
      count: 1,
      paths: [TRACKS[1]!.path],
      reason: 'failed',
    });
    expect(env.info().written).toMatchObject({ files: 2 });
    expect(env.file(1)['DATE']).toBeUndefined();
    env.refuse.clear();
    await env.service.write(KEY);
    expect(env.info()).toMatchObject({ failures: null, written: { files: 3 } });
    expect(env.file(1)['DATE']).toEqual(['2010-09-19']);
    await env.service.undo(KEY);
    expect(env.file(0)['DATE']).toBeUndefined();
    expect(env.file(1)['DATE']).toBeUndefined();
  });

  it('写入后被别处改过的文件，撤销时不覆盖', async () => {
    const env = await setup();
    env.service.want(KEY);
    await env.settled();
    await env.service.write(KEY);
    env.files.set(TRACKS[0]!.path, { ...env.file(0), DATE: '1999' });
    await env.service.undo(KEY);
    expect(env.file(0)['DATE']).toBe('1999');
    expect(env.file(1)['DATE']).toBeUndefined();
    expect(env.info().failures).toEqual({
      kind: 'undo',
      count: 1,
      paths: [TRACKS[0]!.path],
      reason: 'changed',
    });
  });

  it('读不出标签的文件不参与写入', async () => {
    const env = await setup();
    env.files.delete(TRACKS[2]!.path);
    env.service.want(KEY);
    await env.settled();
    expect(env.info().unread).toBe(1);
    expect(env.info().tracks).toHaveLength(2);
    await env.service.write(KEY);
    expect(env.files.has(TRACKS[2]!.path)).toBe(false);
  });
});

describe('离开再回来', () => {
  it('勾选还在，标签重读一遍', async () => {
    const env = await setup();
    const leave = env.service.want(KEY);
    await env.settled();
    env.service.edit(KEY, 'label', { on: false });
    leave();
    for (const [path, tags] of env.files) env.files.set(path, { ...tags, DATE: '2010.09.19' });
    env.service.want(KEY);
    await vi.waitFor(() =>
      expect(env.proposals()).toEqual([
        ['genre', 'Doujin', false],
        ['label', 'FELT', false],
        ['catalog', 'FELT-001', true],
      ]),
    );
  });
});

describe('来源的状态', () => {
  it('连不上与没找到分开，重试后补上', async () => {
    const env = await setup('none');
    env.answerMusicbrainz(() => null);
    env.service.want(KEY);
    await env.settled();
    expect(env.info().sources.mb.phase).toBe('failed');
    env.answerMusicbrainz(() => ({ releases: [] }));
    env.service.retry(KEY, 'mb');
    await vi.waitFor(() => expect(env.info().sources.mb.phase).toBe('none'));
  });

  it('模块装好后自动补查，已勾选的不变', async () => {
    const env = await setup('none');
    env.service.want(KEY);
    await env.settled();
    env.service.edit(KEY, 'label', { on: false });
    env.store.set(env.state, musicStatusRead(ableSources('wy')));
    await vi.waitFor(() => expect(env.info().sources.wy.phase).toBe('matched'));
    expect(env.proposals()).toContainEqual(['label', 'FELT', false]);
    expect(env.info().sources.tx.phase).toBe('not-installed');
  });

  it('MusicBrainz 有几个编号不同的版本时，不替用户选定编号', async () => {
    const env = await setup('none');
    const other = {
      ...RELEASE,
      id: 'b6f672bc-12e5-4fc7-b2a9-01212f2c1a21',
      'label-info': [{ 'catalog-number': 'FELT-001R', label: { name: 'FELT' } }],
    };
    env.answerMusicbrainz(() => ({ releases: [RELEASE, other] }));
    env.service.want(KEY);
    await env.settled();
    expect(env.proposals()).toEqual([
      ['date', '2010-09-19', true],
      ['label', 'FELT', false],
      ['catalog', 'FELT-001', false],
    ]);
  });

  it('登录过期时单独标出', async () => {
    const env = await setup();
    env.failWith('authentication');
    env.service.want(KEY);
    await env.settled();
    expect(env.info().sources.wy.phase).toBe('sign-in');
  });

  it('手动选定专辑后，其余来源按它的名称重新查找，先前的修改作废', async () => {
    const env = await setup();
    env.service.want(KEY);
    await env.settled();
    env.service.edit(KEY, 'label', { text: 'Other' });
    const { signal } = new AbortController();
    const [candidate] = await env.service.search('wy', 'Milky Wink', signal);
    const found = await env.service.compare(KEY, 'wy', candidate!, signal);
    expect(found.matched).toBe(3);
    const queries: string[] = [];
    env.answerMusicbrainz(() => ({ releases: [] }), queries);
    env.service.choose(KEY, 'wy', {
      ...found,
      record: { ...found.record, title: 'Milky Wink II', date: '2012-01-01' },
    });
    await env.settled();
    expect(queries[0]).toContain('Milky Wink II');
    expect(matchOf(env.info())).toMatchObject({
      id: 'wy',
      found: { record: { title: 'Milky Wink II' } },
    });
    expect(env.info().sources.mb.phase).toBe('none');
    await vi.waitFor(() =>
      expect(env.proposals()).toEqual([
        ['date', '2012-01-01', true],
        ['genre', 'Doujin', false],
      ]),
    );
  });
});

describe('对话框', () => {
  it('单张写入后关闭，提示里可以撤销', async () => {
    const env = await setup();
    env.service.open(ALBUM);
    expect(env.review()).toEqual({ keys: [KEY], at: 0, batch: false });
    env.service.want(KEY);
    await env.settled();
    await env.service.write(KEY);
    expect(env.review()).toBeNull();
    expect(env.notice()).toMatchObject({ params: { count: 3 }, action: { label: 'album.undo' } });
    env.notice()!.action!.run();
    await vi.waitFor(() => expect(env.file(0)['DATE']).toBeUndefined());
  });

  it('依次核对几张：写完转到下一张，越过最后一张时关闭', async () => {
    const env = await setup();
    env.service.openAll([ALBUM, albumRow('Beta', 'FELT')], 0);
    env.service.want(KEY);
    await env.settled();
    await env.service.write(KEY);
    expect(env.review()).toMatchObject({ at: 1, batch: true });
    env.service.step(-1);
    expect(env.review()).toMatchObject({ at: 0 });
    env.service.step(1);
    env.service.step(1);
    expect(env.review()).toBeNull();
  });

  it('有文件没写进去时停在这一张；对话框已关掉时改出提示', async () => {
    const env = await setup();
    env.refuse.add(TRACKS[1]!.path);
    env.service.open(ALBUM);
    env.service.want(KEY);
    await env.settled();
    await env.service.write(KEY);
    expect(env.review()).not.toBeNull();
    expect(env.notice()).toBeNull();
    env.service.close();
    await env.service.write(KEY);
    expect(env.notice()).toMatchObject({
      params: { count: 1 },
      action: { label: 'albumBatch.view' },
    });
  });
});

it('写入会毁掉原有文字的 WAV 不写，同一张里的其余文件照写', () => {
  const row = (path: string) => albumTrackRow('Milky Wink', 'FELT', path, { path });
  const field = {
    field: 'date' as const,
    text: '2010',
    origin: null,
    now: null,
    on: true,
    perTrack: null,
  };
  const { plan, wavs } = writePlan(
    {
      tracks: ['a.wav', 'b.WAV', 'c.flac'].map((name) => row(`D:\\Music\\${name}`)),
      tags: [
        [{ name: 'TITLE', values: ['Sea'] }],
        [{ name: 'TITLE', values: ['海'] }],
        [{ name: 'TITLE', values: ['海'] }],
      ],
    },
    [field],
  );
  expect(plan.map(({ at }) => at)).toEqual([0, 2]);
  expect(wavs).toEqual(['D:\\Music\\b.WAV']);
});
