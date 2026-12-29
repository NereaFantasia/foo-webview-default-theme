import { createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { albumKeyOf } from '../../../src/host/libraryContract.ts';
import { DEFAULT_LIST_SORT } from '../../../src/library/album-list/listSort.ts';
import { albumPatternsAtom, startAlbumPatterns } from '../../../src/library/albumPatterns.ts';
import { startBrowserPrefs, wallSortAtom } from '../../../src/library/albums/browserPrefs.ts';
import { libraryTracksAtom, startLibraryTracks } from '../../../src/library/libraryTracks.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { hostFailure, type ConfigValue } from '../../fixtures/hostAnswers.ts';
import { albumRow, albumTrackRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';
import { wholeLibrary } from '../../fixtures/wholeLibrary.ts';

const PATTERNS_KEY = 'defaultTheme.browser.albumPatterns';
const KIND_KEY = albumKeyOf(albumRow('Kind of Blue', 'Miles Davis'));
const LIVE_KEY = albumKeyOf(albumRow('Live', 'Band'));

// 库序里第二首排在前面：首曲要按碟号、曲号取
const SECOND = albumTrackRow('Kind of Blue', 'Miles Davis', 'Freddie', { trackNumber: 2 });
const FIRST = albumTrackRow('Kind of Blue', 'Miles Davis', 'So What', { trackNumber: 1 });
const CUE = albumTrackRow('Live', 'Band', 'Opening', {
  path: 'file://E:\\Music\\Live\\live.cue',
  subsong: 3,
});
const SILENT = albumTrackRow('Lost', 'Nobody', 'Track');

function setup(config: Record<string, ConfigValue>) {
  const host = installFakeHost({ config });
  host.answer('library.search', wholeLibrary([SECOND, FIRST, CUE, SILENT]));
  const store = createStore();
  const library = startLibraryTracks(store, () => 0, host.fb);
  const patterns = startAlbumPatterns(store, library, host.fb, createMemoryConfigWriter(host.fb));
  onTestFinished(() => {
    patterns.dispose();
    library.dispose();
  });
  const evaluated = () =>
    host
      .callsTo('titleformat.evalBatch')
      .filter((call) => Array.isArray(call['paths']) && call['paths'].length > 0);
  return { host, store, library, patterns, evaluated };
}

it('对话框的示例只对给的几张专辑求值、不改状态，无法编译答 invalid；保存的串写进 config 并重新校验', async () => {
  const { host, store, library, patterns } = setup({});
  host.answer('titleformat.evalBatch', (params) => {
    const pattern = String(params['pattern']);
    if (pattern === '$if(') return hostFailure('INVALID_PARAMS');
    const paths = Array.isArray(params['paths']) ? params['paths'].map(String) : [];
    return {
      success: true,
      pattern,
      total: paths.length,
      successCount: paths.length,
      errorCount: 0,
      results: paths.map((path) => ({
        path,
        success: true,
        result: path.endsWith('|subsong:3') ? '2001' : '',
        infoAvailable: true,
      })),
    };
  });
  library.want();
  await vi.waitFor(() => expect(store.get(libraryTracksAtom).status).toBe('ready'));
  const kind = albumRow('Kind of Blue', 'Miles Davis');
  const live = albumRow('Live', 'Band');
  expect(await patterns.preview('[%date%]', [live, kind])).toEqual({
    status: 'ready',
    values: ['2001', ''],
  });
  expect(await patterns.preview('$if(', [kind])).toEqual({ status: 'invalid' });
  expect(store.get(albumPatternsAtom).sort).toMatchObject({ pattern: '', status: 'idle' });

  expect(await patterns.set('sort', '[%date%]')).toBe(true);
  expect(host.config.get(PATTERNS_KEY)).toEqual({ version: 1, sort: '[%date%]', section: '' });
  await vi.waitFor(() =>
    expect(store.get(albumPatternsAtom).sort).toMatchObject({ pattern: '[%date%]', usable: true }),
  );
});

it('有人要值时才对每张专辑碟号、曲号序的首曲求值，CUE 曲目带子曲号；读不到信息与空值的专辑没有值', async () => {
  const { host, store, patterns, evaluated } = setup({
    [PATTERNS_KEY]: { version: 1, sort: '%date%', section: '' },
  });
  host.answer('titleformat.evalBatch', (params) => {
    const paths = Array.isArray(params['paths']) ? params['paths'].map(String) : [];
    return {
      success: true,
      pattern: String(params['pattern']),
      total: paths.length,
      successCount: paths.length,
      errorCount: 0,
      results: paths.map((path) =>
        path.endsWith('So What.flac')
          ? { path, success: true, result: '1959', infoAvailable: true }
          : path.endsWith('|subsong:3')
            ? { path, success: true, result: '2001', infoAvailable: true }
            : { path, success: true, result: '?', infoAvailable: false },
      ),
    };
  });
  await patterns.ready;
  await vi.waitFor(() => expect(store.get(albumPatternsAtom).sort.usable).toBe(true));
  expect(evaluated()).toEqual([]);

  patterns.want();
  await vi.waitFor(() => expect(store.get(albumPatternsAtom).sort.status).toBe('ready'));
  expect(evaluated()).toHaveLength(1);
  expect(evaluated()[0]?.['paths']).toEqual([FIRST.path, `${CUE.path}|subsong:3`, SILENT.path]);
  expect(store.get(albumPatternsAtom).sort.values).toEqual(
    new Map([
      [KIND_KEY, '1959'],
      [LIVE_KEY, '2001'],
    ]),
  );
  expect(store.get(albumPatternsAtom).section).toMatchObject({ pattern: '', status: 'idle' });
});

it('排序串无法编译时按没设处理：选了自定义字符串的封面墙按缺省排序，存着的偏好不改，也不求值', async () => {
  const wallSort = { field: 'custom', descending: true };
  const { host, store, patterns, evaluated } = setup({
    [PATTERNS_KEY]: { version: 1, sort: '$if(', section: '' },
    'defaultTheme.browser.wallSort.v1': wallSort,
  });
  host.answer('titleformat.evalBatch', hostFailure('INVALID_PARAMS'));
  const prefs = startBrowserPrefs(store, host.fb, createMemoryConfigWriter(host.fb));
  onTestFinished(() => prefs.dispose());
  await Promise.all([patterns.ready, prefs.ready]);
  await vi.waitFor(() => expect(store.get(albumPatternsAtom).sort.usable).toBe(false));
  expect(store.get(wallSortAtom).sort).toEqual(DEFAULT_LIST_SORT);
  expect(host.config.get('defaultTheme.browser.wallSort.v1')).toEqual(wallSort);
  patterns.want();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(evaluated()).toEqual([]);
});

it('整批求值没有答复时报失败、不留部分的值；重试后重新求值', async () => {
  const { host, store, patterns } = setup({
    [PATTERNS_KEY]: { version: 1, sort: '', section: '%genre%' },
  });
  host.answer('titleformat.evalBatch', (params) => {
    const paths = Array.isArray(params['paths']) ? params['paths'].map(String) : [];
    if (paths.length > 0) return hostFailure('OPERATION_FAILED');
    return {
      success: true,
      pattern: String(params['pattern']),
      total: 0,
      successCount: 0,
      errorCount: 0,
      results: [],
    };
  });
  await patterns.ready;
  patterns.want();
  await vi.waitFor(() => expect(store.get(albumPatternsAtom).section.status).toBe('failed'));
  expect(store.get(albumPatternsAtom).section.values).toBeNull();

  host.answer('titleformat.evalBatch', (params) => {
    const paths = Array.isArray(params['paths']) ? params['paths'].map(String) : [];
    return {
      success: true,
      pattern: String(params['pattern']),
      total: paths.length,
      successCount: paths.length,
      errorCount: 0,
      results: paths.map((path) => ({ path, success: true, result: 'Jazz', infoAvailable: true })),
    };
  });
  await patterns.retry();
  await vi.waitFor(() => expect(store.get(albumPatternsAtom).section.status).toBe('ready'));
  expect(store.get(albumPatternsAtom).section.values?.get(KIND_KEY)).toBe('Jazz');
});
