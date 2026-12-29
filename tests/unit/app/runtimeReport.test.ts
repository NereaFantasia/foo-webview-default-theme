import type { AlbumInfo } from 'foo-webview-sdk';
import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { createRuntimeReport } from '../../../src/app/runtimeReport.ts';
import { ALBUM_LIMIT, startAlbums } from '../../../src/library/albums.ts';
import { startLibraryRoots } from '../../../src/library/albums/libraryRoots.ts';
import { albumRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const LARGER = '{E7E2D6D3-A70A-4A43-9C68-5155CD0281C8}';
const MAX_SIZE = '{DEA42069-3C7F-417B-9DBA-35E23382F8E6}';

function root(absolutePath: string) {
  return {
    id: absolutePath,
    displayName: 'Music',
    rawPath: absolutePath,
    absolutePath,
    trackCount: 10,
  };
}

const ALBUMS: AlbumInfo[] = [
  albumRow('A', 'X', {
    firstTrackPath: 'file-relative://..\\Music\\A\\01.flac',
    firstTrackAbsolutePath: 'E:\\Music\\A\\01.flac',
  }),
  albumRow('B', 'X', { firstTrackAbsolutePath: 'E:\\Music\\X\\B\\01.flac' }),
];

/** 媒体库、库根与 fb2k 设置都答好，等它们读进原子 */
async function setup() {
  const host = installFakeHost({
    answers: {
      library: {
        getRoots: {
          success: true,
          enabled: true,
          roots: [root('C:\\Music'), root('E:\\Music'), root('\\\\nas\\music')],
          total: 3,
          indexedTracks: 30,
          skippedTracks: 0,
          fromCache: false,
        },
      },
    },
  });
  host.answer('library.getAlbums', {
    success: true,
    albums: ALBUMS,
    total: ALBUMS.length,
    offset: 0,
    limit: ALBUM_LIMIT,
    hasMore: false,
    includeCover: false,
    fromCache: false,
  });
  host.answer('config.getAdvancedConfigValue', (params) => {
    const guid = String(params['guid']);
    return guid === MAX_SIZE
      ? { success: true, name: 'max', guid, type: 'integer', value: 64 }
      : { success: true, name: 'prefer', guid, type: 'radio', value: guid === LARGER };
  });
  const store = createStore();
  startAlbums(store, host.fb);
  await startLibraryRoots(store, host.fb).ready;
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { host, store };
}

describe('createRuntimeReport', () => {
  it('媒体库一行写首曲的路径形态与库根是否在系统盘，不写盘符与目录名；后端的输出逐行脱敏', async () => {
    const { host, store } = await setup();
    const asked: string[] = [];
    const report = createRuntimeReport(
      store,
      {
        request: (path) => {
          asked.push(path);
          return Promise.resolve({
            systemDrive: 'C:',
            lines: ['05:00:00.000 ERROR 读取 E:\\Music\\A\\cover.jpg 失败'],
          });
        },
      },
      host.fb,
    );
    expect(await report.sections()).toEqual([
      '[library] enabled=yes albums=2 tracks=20 firstTrack=portable:1,drive:1 ' +
        'roots=drive(system:yes),drive(system:no),unc',
      '[fb2k albumArt] prefer=larger maxExternalMB=64',
      '[backend log] 1 lines',
      '05:00:00.000 ERROR 读取 <path>',
    ]);
    expect(asked).toEqual(['/diagnostics']);
  });

  it('后端没连上：写明取不到，库根是否在系统盘写 unknown', async () => {
    const { host, store } = await setup();
    const report = createRuntimeReport(
      store,
      { request: () => Promise.reject(new Error('本地后端尚未连接')) },
      host.fb,
    );
    const [library, , backend] = await report.sections();
    expect(library).toMatch(/ roots=drive\(system:unknown\),drive\(system:unknown\),unc$/);
    expect(backend).toBe('[backend log] unavailable');
  });
});
