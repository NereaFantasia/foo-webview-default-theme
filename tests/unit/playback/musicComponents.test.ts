import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { MusicClientError } from '../../../src/playback/musicClient.ts';
import { startMusicComponents } from '../../../src/playback/musicComponents.ts';
import type { MusicStatusRead } from '../../../src/playback/musicStatus.ts';
import type { ModuleRoots, MusicComponentEntry } from '../../../src/server/ncmComponent.ts';
import { musicStatusRead } from '../../fixtures/music.ts';

const PACKAGE = { version: '4.41.1', size: 1000, unpackedSize: 3000, licenses: ['MIT'] };
const entry = (patch: Partial<MusicComponentEntry> = {}): MusicComponentEntry => ({
  name: 'ncm',
  package: PACKAGE,
  phase: 'missing',
  received: 0,
  failure: null,
  installed: null,
  update: null,
  ...patch,
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** `answers` 按发出的先后收集每一次读，由用例决定何时答、答什么 */
function prepare() {
  const answers: ((value: MusicComponentEntry[] | Error) => void)[] = [];
  const client = {
    components: vi.fn(
      () =>
        new Promise<MusicComponentEntry[]>((resolve, reject) =>
          answers.push((value) => (value instanceof Error ? reject(value) : resolve(value))),
        ),
    ),
    install: vi.fn<(name: string) => Promise<MusicComponentEntry>>(async () =>
      entry({ phase: 'downloading' }),
    ),
    moduleCatalog: vi.fn<(roots: ModuleRoots) => Promise<void>>(async () => {}),
  };
  const connected = atom<MusicStatusRead>({ status: 'unknown' });
  const status = { refresh: vi.fn(), state: connected };
  const roots = atom<ModuleRoots | null>(null);
  const auto = atom(false);
  const revert = atom(false);
  const store = createStore();
  const service = startMusicComponents(store, { client, status, updates: { roots, auto, revert } });
  onTestFinished(() => service.dispose());
  const answer = async (index: number, value: MusicComponentEntry[] | Error) => {
    answers[index]?.(value);
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    answer,
    client,
    status,
    service,
    current: () => store.get(service.state),
    connect: () => store.set(connected, musicStatusRead([])),
    publish: (root: string | null, nightly?: string | null) =>
      store.set(roots, root === null ? null : nightly === undefined ? { root } : { root, nightly }),
    automatic: () => store.set(auto, true),
    revert: () => store.set(revert, true),
  };
}

describe('来源包的安装状态', () => {
  it('读到状态；读不到时记下原因', async () => {
    const { answer, current, service, status } = prepare();
    expect(current()).toEqual({ status: 'unknown' });
    service.refresh();
    await answer(0, [entry({ phase: 'installed' })]);
    expect(current()).toMatchObject({ status: 'ready', components: [{ phase: 'installed' }] });
    service.refresh();
    await answer(1, new MusicClientError('backend-unavailable'));
    expect(current()).toEqual({ status: 'failed', failure: 'backend-unavailable' });
    expect(status.refresh).not.toHaveBeenCalled();
  });

  it('没有界面在看也跟到装完，随后重读在线音乐状态，不再轮询', async () => {
    const { answer, client, current, service, status } = prepare();
    void service.install('ncm');
    await vi.advanceTimersByTimeAsync(0);
    await answer(0, [entry({ phase: 'downloading', received: 10 })]);
    expect(current()).toMatchObject({ components: [{ phase: 'downloading', received: 10 }] });
    await vi.advanceTimersByTimeAsync(500);
    expect(status.refresh).not.toHaveBeenCalled();
    await answer(1, [entry({ phase: 'installed', received: 1000 })]);
    expect(status.refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.components).toHaveBeenCalledTimes(2);
  });

  it('途中读失败，之后再读到已装好时补上重读', async () => {
    const { answer, service, status } = prepare();
    void service.install('ncm');
    await vi.advanceTimersByTimeAsync(0);
    await answer(0, new MusicClientError('backend-unavailable'));
    expect(status.refresh).not.toHaveBeenCalled();
    service.refresh();
    await answer(1, [entry({ phase: 'installed' })]);
    expect(status.refresh).toHaveBeenCalledTimes(1);
  });

  it('晚到的旧读不盖掉开始安装后的进度', async () => {
    const { answer, current, service } = prepare();
    service.refresh();
    void service.install('ncm');
    await vi.advanceTimersByTimeAsync(0);
    await answer(1, [entry({ phase: 'downloading', received: 10 })]);
    await answer(0, [entry()]);
    expect(current()).toMatchObject({ components: [{ phase: 'downloading' }] });
  });
});

describe('线上模块目录', () => {
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const outdated = (name: string, patch: Partial<MusicComponentEntry['update']> = {}) =>
    entry({
      name,
      phase: 'installed',
      installed: '1.0.0',
      update: { package: PACKAGE, phase: 'missing', received: 0, failure: null, ...patch },
    });

  it('取到根清单且后端连上后交一次，再读各包的状态；清单没变时不重交', async () => {
    const { answer, client, connect, current, publish } = prepare();
    publish('清单');
    await flush();
    expect(client.moduleCatalog).not.toHaveBeenCalled();
    connect();
    await flush();
    expect(client.moduleCatalog.mock.calls.map(([roots]) => roots)).toEqual([{ root: '清单' }]);
    await answer(0, [outdated('qq')]);
    expect(current()).toMatchObject({ components: [{ name: 'qq', update: { phase: 'missing' } }] });
    expect(client.install).not.toHaveBeenCalled();
    publish(null);
    publish('清单');
    connect();
    await flush();
    expect(client.moduleCatalog).toHaveBeenCalledTimes(1);
    // 正式版的清单没变，只有每日构建的变了
    publish('清单', '每日构建');
    publish('清单', null);
    await flush();
    expect(client.moduleCatalog.mock.calls.slice(1).map(([roots]) => roots.nightly)).toEqual([
      '每日构建',
      null,
    ]);
  });

  it('后端没答上时等下次再交；后端拒收的不重交', async () => {
    const { client, connect, publish } = prepare();
    client.moduleCatalog.mockRejectedValueOnce(new MusicClientError('backend-unavailable'));
    connect();
    publish('清单');
    await flush();
    client.moduleCatalog.mockRejectedValueOnce(new MusicClientError('invalid-request'));
    connect();
    await flush();
    expect(client.moduleCatalog).toHaveBeenCalledTimes(2);
    connect();
    await flush();
    expect(client.moduleCatalog).toHaveBeenCalledTimes(2);
  });

  it('更新方式是自动时下载已装模块的新版本；没装的、已下载的与加载不了的不下载', async () => {
    const { answer, automatic, client, connect, publish } = prepare();
    automatic();
    connect();
    publish('清单');
    await flush();
    await answer(0, [
      entry({ name: 'kugou' }),
      outdated('qq'),
      outdated('ncm', { phase: 'installed' }),
      outdated('bilibili', { phase: 'installed', failure: 'load' }),
    ]);
    expect(client.install.mock.calls.map(([name]) => name)).toEqual(['qq']);
  });

  it('换回正式版的模块不看更新方式，主题换回时才下载', async () => {
    const { answer, automatic, client, connect, publish, revert } = prepare();
    const back = { ...outdated('qq'), revert: true as const };
    automatic();
    connect();
    publish('清单', null);
    await flush();
    await answer(0, [back]);
    expect(client.install).not.toHaveBeenCalled();
    revert();
    await flush();
    expect(client.install.mock.calls.map(([name]) => name)).toEqual(['qq']);
  });
});
