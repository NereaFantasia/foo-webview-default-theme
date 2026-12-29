import { createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startFolders, foldersFocusAtom } from '../../../../src/library/folders/foldersServices.ts';
import { foldersTreeAtom } from '../../../../src/library/folders/tree/foldersTree.ts';
import { foldersPreviewAtom } from '../../../../src/library/folders/detail/foldersPreview.ts';
import { foldersMediaAtom } from '../../../../src/library/folders/detail/foldersResults.ts';
import {
  foldersDirectory,
  foldersRoot,
  foldersSubject,
  foldersSubjects,
} from '../../../../src/library/folders/tree/foldersModel.ts';
import { startLibraryRoots } from '../../../../src/library/albums/libraryRoots.ts';
import { UnitHost } from '../../../fixtures/unitHost.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import {
  foldersAnswers,
  folderDirectory,
  FOLDER_ROOT,
  FOLDER_TRACKS,
} from '../../../fixtures/foldersLibrary.ts';
import {
  createSnapshotSlot,
  historyAtom,
  startNavHistory,
} from '../../../../src/nav/navHistory.ts';

function setup() {
  const host = new UnitHost({ answers: foldersAnswers() });
  const store = createStore();
  const history = startNavHistory(store, { id: 'folders' });
  const libraryRoots = startLibraryRoots(store, host.fb);
  const service = startFolders(
    store,
    {
      history,
      libraryRoots,
      record: vi.fn(),
      openPlaylist: vi.fn(),
      stamp: () => 0,
    },
    host.fb,
  );
  onTestFinished(() => {
    service.dispose();
    libraryRoots.dispose();
    host.dispose();
  });
  return { host, store, service, history };
}
it('目录访问共用全局历史，离开快照保存旧主体，连续后退不会用迟到预览改写历史', async () => {
  const env = setup();
  env.service.want();
  await vi.waitFor(() => expect(env.store.get(foldersTreeAtom).status).toBe('ready'));
  const keys = ['Alpha', 'Beta', 'Alpha/Disc'].map(
    (path) => foldersDirectory(folderDirectory(path)).key,
  );
  const [alpha, beta, disc] = keys;
  if (!alpha || !beta || !disc) throw new Error('缺少目录');
  await env.service.visit(alpha);
  const entry = env.store.get(historyAtom).entry;
  const slot = createSnapshotSlot<{ focus: string | null }>();
  env.history.registerSnapshot(entry, slot, {
    capture: () => ({ focus: env.store.get(foldersFocusAtom) }),
    restore: () => {},
  });
  await env.service.visit(beta);
  expect(slot.values.get(entry)).toEqual({ focus: alpha });
  await env.service.visit(disc);
  expect(env.history.back()).toBe(true);
  expect(env.history.back()).toBe(true);
  expect(env.store.get(historyAtom).place).toEqual({ id: 'folders', subject: alpha });
  expect(env.store.get(foldersFocusAtom)).toBe(alpha);
  expect(env.history.forward()).toBe(true);
  expect(env.store.get(historyAtom).place.subject).toBe(beta);
  await env.service.open(beta);
  expect(env.store.get(historyAtom).next?.subject).toBe(disc);
});
it('重复访问不加记录，多选预览和树开合不新增历史', async () => {
  const env = setup();
  env.service.want();
  await vi.waitFor(() => expect(env.store.get(foldersTreeAtom).status).toBe('ready'));
  const nodes = ['Alpha', 'Beta'].map((path) => foldersDirectory(folderDirectory(path)));
  await env.service.visit(nodes[0]!.key);
  const entry = env.store.get(historyAtom).entry;
  await env.service.visit(nodes[0]!.key);
  env.service.selectMany(nodes);
  await env.service.tree.expandRecursive([nodes[0]!.key], true);
  expect(env.store.get(historyAtom).entry).toBe(entry);
  expect(env.store.get(historyAtom).place.subject).toBe(foldersSubjects(nodes));
});
it('首次选目录填入当前空记录，后退直接回到之前的页面', async () => {
  const env = setup();
  env.history.navigate({ id: 'albums' });
  env.history.navigate({ id: 'folders' });
  env.service.want();
  await vi.waitFor(() => expect(env.store.get(foldersTreeAtom).status).toBe('ready'));
  const alpha = foldersDirectory(folderDirectory('Alpha'));
  await env.service.visit(alpha.key);
  expect(env.store.get(historyAtom).place.subject).toBe(alpha.key);
  expect(env.history.back()).toBe(true);
  expect(env.store.get(historyAtom).place.id).toBe('albums');
});
it('定位文件所在的目录：库根之下答目录主体，库外答 null，读不到库根答 undefined；只查不动历史', async () => {
  const env = setup();
  env.history.navigate({ id: 'songs' });
  expect(await env.service.locateFile('E:\\Music\\Alpha\\Disc\\a.flac')).toBe(
    // 目录 id 按宿主路径的小写形式算，目录树的缓存查找也不分大小写
    foldersSubject({ rootId: 'E:\\Music', pathId: 'alpha/disc' }),
  );
  expect(await env.service.locateFile('D:\\Elsewhere\\clip.mp4')).toBeNull();
  env.host.answer('library.getRoots', hostFailure('OPERATION_FAILED'));
  expect(await env.service.locateFile('E:\\Music\\Alpha\\Disc\\a.flac')).toBeUndefined();
  expect(env.store.get(historyAtom).place.id).toBe('songs');
});
it('进目录记一条深入历史，主体就是目录；在资源管理器里选中答宿主收没收', async () => {
  const env = setup();
  env.history.navigate({ id: 'songs' });
  const subject = foldersSubject({ rootId: 'E:\\Music', pathId: 'alpha/disc' });
  env.service.enter(subject);
  expect(env.store.get(historyAtom).place).toEqual({ id: 'folders', subject });
  env.host.answer('shell.showInExplorer', { success: true });
  expect(await env.service.showInExplorer('D:\\Elsewhere\\clip.mp4')).toBe(true);
  expect(env.host.callsTo('shell.showInExplorer')).toEqual([{ path: 'D:\\Elsewhere\\clip.mp4' }]);
  env.host.answer('shell.showInExplorer', hostFailure('OPERATION_FAILED'));
  expect(await env.service.showInExplorer('D:\\Elsewhere\\clip.mp4')).toBe(false);
});
it('播放并观看：宿主确认起播后才进视频页，失败留在原处', async () => {
  const env = setup();
  env.history.navigate({ id: 'folders' });
  const target = { nodes: [foldersRoot(FOLDER_ROOT)], tracks: FOLDER_TRACKS };
  env.host.answer('library.addToPlaylist', { success: true, added: 1 });
  await env.service.playAndWatch(target);
  expect(env.store.get(historyAtom).place.id).toBe('folders');
  expect(env.host.callsTo('playlist.playTrack')).toEqual([]);
  env.host.answer('library.addToPlaylist', { success: true, added: FOLDER_TRACKS.length });
  await env.service.playAndWatch(target);
  expect(env.host.callsTo('playlist.playTrack')).toHaveLength(1);
  expect(env.store.get(historyAtom).place.id).toBe('video');
});
it('浏览视频：打开文件夹页并只看视频，文件在库根下就落在它所在的目录', async () => {
  const env = setup();
  env.history.navigate({ id: 'video' });
  await env.service.browseVideo('E:\\Music\\Alpha\\Disc\\clip.mp4');
  expect(env.store.get(foldersMediaAtom)).toBe('video');
  expect(env.store.get(historyAtom).place).toEqual({
    id: 'folders',
    subject: foldersSubject({ rootId: 'E:\\Music', pathId: 'alpha/disc' }),
  });
  env.history.navigate({ id: 'video' });
  env.service.results.setMedia('all');
  await env.service.browseVideo(null);
  expect(env.store.get(foldersMediaAtom)).toBe('video');
  expect(env.store.get(historyAtom).place).toEqual({ id: 'folders' });
  env.history.navigate({ id: 'video' });
  await env.service.browseVideo('D:\\Elsewhere\\clip.mp4');
  expect(env.store.get(historyAtom).place).toEqual({ id: 'folders' });
});
it('只看视频只在这次停留里有效：文件夹页全部离开后复位，下次进入从全部开始', async () => {
  const env = setup();
  const release = env.service.want();
  env.service.results.setMedia('video');
  release();
  await Promise.resolve();
  expect(env.store.get(foldersMediaAtom)).toBe('all');
});
it('浏览视频带进来的筛选不被旧页的卸载清掉：同一次提交里旧页先卸载、新页后挂上', async () => {
  const env = setup();
  const release = env.service.want();
  await env.service.browseVideo(null);
  release();
  const next = env.service.want();
  await Promise.resolve();
  expect(env.store.get(foldersMediaAtom)).toBe('video');
  next();
  await Promise.resolve();
  expect(env.store.get(foldersMediaAtom)).toBe('all');
});
it('两个页面交接时，旧使用者释放不能清掉新页的预览', async () => {
  const env = setup();
  const releaseOld = env.service.want();
  const releaseNew = env.service.want();
  await vi.waitFor(() => expect(env.store.get(foldersTreeAtom).status).toBe('ready'));
  const node = foldersDirectory(folderDirectory('Alpha', 2));
  env.service.select(node);
  await vi.waitFor(() => expect(env.store.get(foldersPreviewAtom).status).toBe('ready'));
  releaseOld();
  expect(env.store.get(foldersPreviewAtom).node?.key).toBe(node.key);
  expect(env.store.get(foldersPreviewAtom).status).toBe('ready');
  releaseNew();
  expect(env.store.get(foldersPreviewAtom).status).toBe('idle');
});
it('目录被移走时明确结束定位，不保留不存在的主体', async () => {
  const env = setup();
  env.service.want();
  await vi.waitFor(() => expect(env.store.get(foldersTreeAtom).status).toBe('ready'));
  const missing = foldersDirectory(folderDirectory('Gone'));
  expect(await env.service.open(missing.key)).toBe(false);
  expect(env.store.get(foldersFocusAtom)).toBeNull();
});
it('多目录主体恢复全部节点，部分目录不存在时不静默缩小选择', async () => {
  const env = setup();
  env.service.want();
  await vi.waitFor(() => expect(env.store.get(foldersTreeAtom).status).toBe('ready'));
  const nodes = ['Alpha/Disc', 'Beta'].map((path) => foldersDirectory(folderDirectory(path)));
  expect(await env.service.open(foldersSubjects(nodes))).toBe(true);
  await vi.waitFor(() => expect(env.store.get(foldersPreviewAtom).status).toBe('ready'));
  expect(env.store.get(foldersPreviewAtom).tracks.map((track) => track.title)).toEqual([
    'Amber',
    'Blue',
  ]);
  expect(
    env.store.get(foldersTreeAtom).expanded.has(foldersDirectory(folderDirectory('Alpha')).key),
  ).toBe(true);
  expect(
    await env.service.open(foldersSubjects([...nodes, foldersDirectory(folderDirectory('Gone'))])),
  ).toBe(false);
  expect(env.store.get(foldersPreviewAtom).tracks).toEqual([]);
});
