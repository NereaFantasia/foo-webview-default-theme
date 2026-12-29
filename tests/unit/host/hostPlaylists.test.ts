import type { PlaylistInfo } from 'foo-webview-sdk';
import { describe, expect, it } from 'vitest';
import {
  activateAutoplaylist,
  createPlaylist,
  uniqueName,
} from '../../../src/host/hostPlaylists.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { playlistGuid, playlistRow } from '../../fixtures/libraryRows.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

const JAZZ = 'genre IS Jazz';
const NEW_GUID = playlistGuid(9);

function withLists(host: UnitHost, playlists: PlaylistInfo[]) {
  host.answer('playlist.getAll', { success: true, playlists, count: playlists.length });
}

/** 各张自动播放列表读回的规则，按 GUID 给；`query` 为 null 是别的提供者建的、读不出 */
function withRules(
  host: UnitHost,
  rules: Record<string, { query: string | null; sort: string | null }>,
) {
  host.answer('playlist.getAutoplaylistQuery', (params) => {
    const guid = String(params['playlistGuid']);
    const rule = rules[guid];
    return rule
      ? {
          success: true,
          isAutoplaylist: true,
          playlist: 0,
          playlistGuid: guid,
          ...rule,
          keepSorted: false,
          source: 'sdk',
        }
      : hostFailure('NOT_FOUND');
  });
}

function answerCreate(host: UnitHost, onCreate: () => void = () => {}) {
  host.answer('playlist.createAutoplaylist', (params) => {
    onCreate();
    return {
      success: true,
      index: 9,
      playlist: 9,
      guid: NEW_GUID,
      name: String(params['name']),
      query: String(params['query']),
    };
  });
  host.answer('playlist.setActive', { success: true });
  host.answer('playlist.remove', { success: true });
}

describe('新列表的名字', () => {
  it('重名就加序号，直到不重', () => {
    expect(uniqueName('New Playlist', ['Default'])).toBe('New Playlist');
    expect(uniqueName('New Playlist', ['New Playlist', 'New Playlist (2)'])).toBe(
      'New Playlist (3)',
    );
  });

  it('新建的列表与已有的重名时加序号；读不到列表清单时用原名', async () => {
    const host = installFakeHost();
    withLists(host, [playlistRow(0, 'Mix'), playlistRow(1, 'Mix (2)')]);
    host.answer('playlist.create', { success: true, index: 2, guid: NEW_GUID });
    await createPlaylist(host.fb, 'Mix');
    host.answer('playlist.getAll', hostFailure('OPERATION_FAILED'));
    await createPlaylist(host.fb, 'Mix');
    expect(host.callsTo('playlist.create')).toEqual([{ name: 'Mix (3)' }, { name: 'Mix' }]);
  });
});

describe('同一个对象再建自动播放列表', () => {
  it('已有查询与排序都相同的自动播放列表时不再建，切到那一张', async () => {
    const host = installFakeHost();
    withLists(host, [
      playlistRow(0, 'Default'),
      playlistRow(1, 'Jazz', { isAutoplaylist: true }),
      playlistRow(2, 'Other', { isAutoplaylist: true }),
      playlistRow(3, 'My Jazz', { isAutoplaylist: true }),
    ]);
    withRules(host, {
      [playlistGuid(1)]: { query: JAZZ, sort: '%title%' },
      [playlistGuid(2)]: { query: null, sort: null },
      [playlistGuid(3)]: { query: JAZZ, sort: '' },
    });
    answerCreate(host);
    expect(await activateAutoplaylist(host.fb, 'Jazz', { query: JAZZ })).toBe(playlistGuid(3));
    expect(host.callsTo('playlist.createAutoplaylist')).toEqual([]);
    expect(host.callsTo('playlist.setActive')).toEqual([{ playlistGuid: playlistGuid(3) }]);
  });

  it('没有同样的就新建，名字重名时加序号，再切到新建的那张', async () => {
    const host = installFakeHost();
    withLists(host, [playlistRow(1, 'Jazz', { isAutoplaylist: true })]);
    withRules(host, { [playlistGuid(1)]: { query: JAZZ, sort: '%title%' } });
    answerCreate(host);
    expect(await activateAutoplaylist(host.fb, 'Jazz', { query: JAZZ, keepSorted: true })).toBe(
      NEW_GUID,
    );
    expect(host.callsTo('playlist.createAutoplaylist')).toEqual([
      { name: 'Jazz (2)', query: JAZZ, sort: '', keepSorted: true },
    ]);
    expect(host.callsTo('playlist.setActive')).toEqual([{ playlistGuid: NEW_GUID }]);
  });

  it('新建之后请求已过时，删掉新建的那张，不切换', async () => {
    const host = installFakeHost();
    withLists(host, []);
    let current = true;
    answerCreate(host, () => {
      current = false;
    });
    expect(await activateAutoplaylist(host.fb, 'Jazz', { query: JAZZ }, () => current)).toBe(null);
    expect(host.callsTo('playlist.remove')).toEqual([{ playlistGuid: NEW_GUID }]);
    expect(host.callsTo('playlist.setActive')).toEqual([]);
  });
});
