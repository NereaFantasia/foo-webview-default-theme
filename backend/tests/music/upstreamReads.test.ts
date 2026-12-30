import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openUpstreamCache } from '../../music/upstreamCache.ts';
import { createUpstreamReads } from '../../music/upstreamReads.ts';
import type { MusicCategoryPage } from '../../../src/server/musicCategory.ts';
import type { MusicRef } from '../../../src/server/musicObjects.ts';
import { musicAlbum } from '../../../tests/fixtures/music.ts';

const signal = () => new AbortController().signal;

async function setup() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-reads-')));
  const replies = openUpstreamCache(join(directory, 'upstream.sqlite'));
  onTestFinished(async () => {
    replies.close();
    await rm(directory, { recursive: true, force: true });
  });
  const uninstall = new AbortController();
  const owned = {
    categories: vi.fn(async () => [
      { ref: { platform: 'am', id: '1' }, title: '国语流行', image: null },
    ]),
    category: vi.fn<(ref: MusicRef, signal: AbortSignal) => Promise<MusicCategoryPage>>(
      async () => ({ banners: [], groups: [] }),
    ),
    artistAlbums: vi.fn(async () => ({
      items: [musicAlbum('1')],
      nextCursor: null,
      total: 1,
      discardedCount: 0,
    })),
  };
  const reads = createUpstreamReads({
    replies,
    ownerOf: () => owned as never,
    accountOf: () => null,
    hold: (read) => read(uninstall.signal),
  });
  return { reads, owned, uninstall };
}

const pageOf = (id: string) => ({ ref: { platform: 'am', id } });

it('类别与类别页存下来，有效期内不再问来源包；不同类别各存各的', async () => {
  const { reads, owned } = await setup();
  const first = await reads.categories({ platform: 'am' }, signal());
  expect(first.map((item) => item.title)).toEqual(['国语流行']);
  await reads.categories({ platform: 'am' }, signal());
  expect(owned.categories).toHaveBeenCalledOnce();

  await Promise.all([reads.category(pageOf('1'), signal()), reads.category(pageOf('1'), signal())]);
  await reads.category(pageOf('1'), signal());
  expect(owned.category).toHaveBeenCalledOnce();
  await reads.category(pageOf('2'), signal());
  expect(owned.category.mock.calls.map(([ref]) => ref.id)).toEqual(['1', '2']);
});

it('请求方撤销只影响自己，取数接着做完并存下；卸载来源包时取数停下', async () => {
  const { reads, owned, uninstall } = await setup();
  let finish = () => {};
  owned.category.mockImplementationOnce(
    () => new Promise((resolve) => (finish = () => resolve({ banners: [], groups: [] }))),
  );
  const leaving = new AbortController();
  const left = reads.category(pageOf('1'), leaving.signal);
  leaving.abort();
  await expect(left).rejects.toMatchObject({ code: 'cancelled' });
  expect(owned.category.mock.calls[0]?.[1].aborted).toBe(false);
  finish();
  await reads.category(pageOf('1'), signal());
  expect(owned.category).toHaveBeenCalledOnce();

  uninstall.abort();
  await reads.category(pageOf('2'), signal());
  expect(owned.category.mock.calls[1]?.[1].aborted).toBe(true);
});

it('艺人的专辑名单按页存下来，有效期内不再问来源包', async () => {
  const { reads, owned } = await setup();
  const page = (cursor: string | null) => ({ ref: { platform: 'wy', id: '7' }, cursor });
  for (let time = 0; time < 2; time += 1) {
    const { items } = await reads['artist-albums'](page(null), signal());
    expect(items.map((album) => album.ref.id)).toEqual(['1']);
  }
  expect(owned.artistAlbums).toHaveBeenCalledOnce();
  await reads['artist-albums'](page('200'), signal());
  expect(owned.artistAlbums).toHaveBeenCalledTimes(2);
});
