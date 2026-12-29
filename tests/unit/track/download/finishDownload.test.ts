import { describe, expect, it } from 'vitest';
import { finishDownload, type FinishInput } from '../../../../src/track/download/finishDownload.ts';
import { installDownloadHost, type DownloadHostOptions } from '../../../fixtures/downloadHost.ts';

const STAGED = 'C:\\profile\\tmp\\a1.flac';
const INPUT: FinishInput = {
  staged: STAGED,
  extension: 'flac',
  tags: { TITLE: ['晴天'], ONLINE_SOURCE: ['wy:186016'] },
  customFields: [],
  cover: new Uint8Array([0xff, 0xd8]),
  durationMs: 269_000,
  root: 'E:\\Music\\下载',
  segments: ['%album artist%', '%title%'],
};
const TARGET = 'E:\\Music\\下载\\周杰伦\\晴天.flac';

function setup(options: DownloadHostOptions = {}) {
  const env = installDownloadHost(options);
  const written = () => env.host.callsTo('metadata.write').map((params) => params['tags']);
  return { ...env, written };
}

describe('把下载好的临时文件放进下载位置', () => {
  it('写标签与封面，按模式算出路径，不覆盖地移过去', async () => {
    const { host, written } = setup();
    expect(await finishDownload(host.fb, INPUT)).toEqual({ outcome: 'saved', path: TARGET });
    expect(written()).toEqual([INPUT.tags]);
    expect(host.callsTo('metadata.embedArtwork')).toHaveLength(1);
    expect(host.callsTo('file.moveAsync')[0]).toMatchObject({
      items: [{ source: STAGED, destination: TARGET }],
      overwrite: false,
    });
  });

  it('自定义字段在写好标签之后求值，再写进同一个文件', async () => {
    const { host, written } = setup();
    const customFields = [{ name: 'GROUPING', pattern: '$upper(%title%)' }];
    await finishDownload(host.fb, { ...INPUT, customFields });
    expect(written()).toEqual([INPUT.tags, { GROUPING: ['晴天'] }]);
  });

  it('时长比曲库记录短得多时当作试听，不移动', async () => {
    const { host } = setup({ seconds: '30.0' });
    expect(await finishDownload(host.fb, INPUT)).toEqual({ outcome: 'preview' });
    expect(host.callsTo('file.moveAsync')).toEqual([]);
  });

  it('同名文件是同一首时跳过，是别的歌时加序号', async () => {
    const same = setup({ taken: { [TARGET]: 'wy:186016' } });
    expect(await finishDownload(same.host.fb, INPUT)).toEqual({
      outcome: 'duplicate',
      path: TARGET,
    });
    expect(same.host.callsTo('file.moveAsync')).toEqual([]);

    const other = setup({ taken: { [TARGET]: 'kg:1' } });
    expect(await finishDownload(other.host.fb, INPUT)).toEqual({
      outcome: 'saved',
      path: 'E:\\Music\\下载\\周杰伦\\晴天 (2).flac',
    });
  });

  it('标签没写进时报失败，不移动', async () => {
    const { host } = setup();
    host.answer('metadata.write', () => ({
      success: false,
      error: 'denied',
      code: 'PERMISSION_DENIED',
    }));
    expect(await finishDownload(host.fb, INPUT)).toEqual({ outcome: 'tag-failed' });
    expect(host.callsTo('file.moveAsync')).toEqual([]);
  });

  describe('换掉原来的文件', () => {
    const OLD = 'E:\\Music\\整理好\\晴天.mp3';
    const BESIDE = 'E:\\Music\\整理好\\晴天 (2).flac';
    const PLACED = 'E:\\Music\\整理好\\晴天.flac';
    const moves = (host: ReturnType<typeof setup>['host']) =>
      host.callsTo('file.moveAsync').map((params) => Object(params['items'])[0]);

    it('放到原来的位置，带上原来的标签，原来的进回收站', async () => {
      const env = setup({ tags: { TITLE: '晴天（改过）', RATING: ['5'] } });
      expect(await finishDownload(env.host.fb, { ...INPUT, replaces: OLD })).toEqual({
        outcome: 'saved',
        path: PLACED,
      });
      expect(env.written()).toEqual([INPUT.tags, { TITLE: ['晴天（改过）'], RATING: ['5'] }]);
      expect(moves(env.host)).toEqual([
        { source: STAGED, destination: BESIDE },
        { source: BESIDE, destination: PLACED },
      ]);
      expect(env.host.callsTo('file.deleteAsync')).toMatchObject([
        { paths: [OLD], moveToTrash: true },
      ]);
    });

    it('没等到移走的结果、原来的文件却已不在时照常换上新的', async () => {
      const env = setup();
      env.trash('failed');
      expect(await finishDownload(env.host.fb, { ...INPUT, replaces: OLD })).toEqual({
        outcome: 'saved',
        path: PLACED,
      });
      expect(env.host.callsTo('file.delete')).toEqual([]);
    });

    it('原来的移不走时撤掉新文件，不动原来的', async () => {
      const env = setup({ taken: { [OLD]: 'wy:186016' } });
      env.trash('failed');
      expect(await finishDownload(env.host.fb, { ...INPUT, replaces: OLD })).toEqual({
        outcome: 'replace-failed',
      });
      expect(moves(env.host)).toHaveLength(1);
      expect(env.host.callsTo('file.delete')).toMatchObject([{ path: BESIDE, moveToTrash: false }]);
    });

    it('放不进原来的文件夹时不动原来的', async () => {
      const env = setup();
      env.move('failed', 'io-error');
      expect(await finishDownload(env.host.fb, { ...INPUT, replaces: OLD })).toEqual({
        outcome: 'move-failed',
      });
      expect(env.host.callsTo('file.deleteAsync')).toEqual([]);
    });

    it('扩展名变了时，播放列表里的条目在原位换成新文件；自动播放列表不动', async () => {
      const env = setup();
      const list = (guid: string, isAutoplaylist = false) => ({
        index: 0,
        guid,
        name: guid,
        trackCount: 9,
        isActive: false,
        isPlaying: false,
        isLocked: false,
        canReorder: true,
        isAutoplaylist,
      });
      env.host.answer('playlist.getAll', () => ({
        success: true,
        playlists: [list('mine'), list('auto', true)],
        count: 2,
      }));
      env.host.answer('playlist.getMatchingRows', () => ({
        success: true,
        playlist: 0,
        playlistGuid: 'mine',
        total: 9,
        items: [2, 5],
        count: 2,
        contentVersion: 'v0',
      }));
      let version = 0;
      const changed = { success: true, addedCount: 1 } as const;
      const next = () => ({ ...changed, contentVersion: `v${(version += 1)}` }) as never;
      env.host.answer('playlist.insertTracks', next);
      env.host.answer('playlist.removeTracks', next);
      await finishDownload(env.host.fb, { ...INPUT, replaces: OLD });
      expect(env.host.callsTo('playlist.getMatchingRows')).toMatchObject([
        { query: `"%path%" IS "${OLD}"` },
      ]);
      expect(env.host.callsTo('playlist.insertTracks')).toMatchObject([
        { position: 2, handles: [PLACED], expectedVersion: 'v0' },
        { position: 5, handles: [PLACED], expectedVersion: 'v2' },
      ]);
      expect(env.host.callsTo('playlist.removeTracks')).toMatchObject([
        { expectedVersion: 'v1' },
        { expectedVersion: 'v3' },
      ]);
      // 宿主据这次写入读进新条目的曲目信息
      expect(env.host.callsTo('metadata.write').at(-1)).toMatchObject({
        path: PLACED,
        tags: { ONLINE_SOURCE: ['wy:186016'] },
      });

      const same = setup();
      await finishDownload(same.host.fb, { ...INPUT, replaces: PLACED });
      expect(same.host.callsTo('playlist.getAll')).toEqual([]);
    });
  });

  it('移动失败时报出来', async () => {
    const { host, move } = setup();
    move('failed', 'io-error');
    expect(await finishDownload(host.fb, INPUT)).toEqual({ outcome: 'move-failed' });
  });
});
