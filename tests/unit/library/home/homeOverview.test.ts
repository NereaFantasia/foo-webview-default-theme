import { createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { LIBRARY_COALESCE_MS } from '../../../../src/host/libraryContract.ts';
import { startHomeOverview } from '../../../../src/library/home/homeOverview.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const STATS = {
  success: true,
  totalTracks: 1200,
  totalAlbums: 96,
  totalArtists: 41,
  totalDuration: 300_000,
  totalSize: 0,
  cacheValid: true,
  lastModified: 0,
} as const;
const SIZE = { tracks: 1200, albums: 96, artists: 41, duration: 300_000 };

function setup() {
  const host = installFakeHost();
  const store = createStore();
  host.answer('library.getStats', STATS);
  const overview = startHomeOverview(store, host.fb);
  onTestFinished(() => overview.dispose());
  return { host, overview, state: () => store.get(overview.state) };
}

it('首次需要时读一次媒体库规模，重复激活不再读', async () => {
  const { host, overview, state } = setup();
  overview.activate();
  overview.activate();
  await vi.waitFor(() => expect(state().status).toBe('ready'));
  expect(state().size).toEqual(SIZE);
  expect(host.callsTo('library.getStats')).toHaveLength(1);
});

it('刷新失败保留旧数字', async () => {
  const { host, overview, state } = setup();
  await overview.refresh();
  host.answer('library.getStats', hostFailure('OPERATION_FAILED'));
  await overview.refresh();
  expect(state()).toMatchObject({ status: 'failed', size: SIZE });
});

it('首页被看着时媒体库变化先不重读；不看时在后台重读，读到前照旧显示', async () => {
  const { host, overview, state } = setup();
  await overview.refresh();
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const release = overview.hold();
  host.emit('library:itemsAdded', { count: 1, handles: [], truncated: false, timestamp: 1 });
  await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS);
  expect(host.callsTo('library.getStats')).toHaveLength(1);
  const held = host.hold('library.getStats');
  release();
  await vi.advanceTimersByTimeAsync(LIBRARY_COALESCE_MS);
  expect(held.pending).toHaveLength(1);
  expect(state()).toMatchObject({ status: 'ready', size: SIZE });
  held.respond(0, { ...STATS, totalTracks: 1201 });
  await vi.advanceTimersByTimeAsync(0);
  expect(state()).toMatchObject({ status: 'ready', size: { ...SIZE, tracks: 1201 } });
});

it('新读完成后忽略旧应答，释放后不再收应答', async () => {
  const { host, overview, state } = setup();
  const held = host.hold('library.getStats');
  const first = overview.refresh();
  await vi.waitFor(() => expect(held.pending).toHaveLength(1));
  const second = overview.refresh();
  await vi.waitFor(() => expect(held.pending).toHaveLength(2));
  held.respond(1);
  await second;
  held.respond(0, hostFailure('OPERATION_FAILED'));
  await first;
  expect(state()).toMatchObject({ status: 'ready', size: SIZE });
  const last = overview.refresh();
  await vi.waitFor(() => expect(held.pending).toHaveLength(1));
  overview.dispose();
  const before = state();
  held.respond(0);
  await last;
  expect(state()).toBe(before);
});
