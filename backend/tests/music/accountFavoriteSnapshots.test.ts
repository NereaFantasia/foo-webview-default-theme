import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccountFavoriteList } from '../../../src/server/musicFavorites.ts';
import { musicTrack } from '../../../tests/fixtures/music.ts';
import { openAccountFavoriteSnapshots } from '../../music/accountFavoriteSnapshots.ts';

const ROOTS: string[] = [];

afterEach(async () => {
  for (const root of ROOTS.splice(0)) await rm(root, { recursive: true, force: true });
});

async function directory() {
  const root = await mkdtemp(join(tmpdir(), 'theme-account-favorites-'));
  ROOTS.push(root);
  return root;
}

const page = (ids: readonly string[], nextCursor: string | null): AccountFavoriteList => ({
  items: ids.map((id) => ({ kind: 'track', item: musicTrack(id), addedAt: Number(id) })),
  nextCursor,
  total: 3,
});

const ids = (saved: { readonly items: readonly { item: { ref: { id: string } } }[] } | null) =>
  saved?.items.map((entry) => entry.item.ref.id) ?? null;

describe('账号收藏的存档', () => {
  it('顺着游标读到最后一页才存下，相邻两页重复的只留一份；重启后读回', async () => {
    const root = await directory();
    const saved = openAccountFavoriteSnapshots(root);
    await saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['3', '2'], '2'));
    expect(await saved.read('wy', '听众', 'track')).toBeNull();
    await saved.record('wy', '听众', { kind: 'track', cursor: '2' }, page(['2', '1'], null));
    expect(ids(await saved.read('wy', '听众', 'track'))).toEqual(['3', '2', '1']);
    await saved.flush();
    const reopened = openAccountFavoriteSnapshots(root);
    expect(await reopened.read('wy', '听众', 'track')).toMatchObject({ total: 3 });
    expect(ids(await reopened.read('wy', '听众', 'track'))).toEqual(['3', '2', '1']);
  });

  it('没等 record 就关闭时，等它写完再关', async () => {
    const root = await directory();
    const saved = openAccountFavoriteSnapshots(root);
    void saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['1'], null));
    await saved.flush();
    expect(ids(await openAccountFavoriteSnapshots(root).read('wy', '听众', 'track'))).toEqual([
      '1',
    ]);
  });

  it('游标接不上或中途换了账号的不存，上一次存下的照旧', async () => {
    const saved = openAccountFavoriteSnapshots(await directory());
    await saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['1'], null));
    await saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['3'], '1'));
    await saved.record('wy', '听众', { kind: 'track', cursor: '9' }, page(['2'], null));
    await saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['3'], '1'));
    await saved.record('wy', '另一位', { kind: 'track', cursor: '1' }, page(['2'], null));
    expect(ids(await saved.read('wy', '听众', 'track'))).toEqual(['1']);
    await saved.flush();
  });

  it('存档只给读取时的账号；删掉的平台重启后也没有', async () => {
    const root = await directory();
    const saved = openAccountFavoriteSnapshots(root);
    await saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['1'], null));
    await saved.record('tx', '听众', { kind: 'track', cursor: null }, page(['2'], null));
    expect(await saved.read('wy', '另一位', 'track')).toBeNull();
    await saved.forget(['wy']);
    await saved.flush();
    const reopened = openAccountFavoriteSnapshots(root);
    expect(await reopened.read('wy', '听众', 'track')).toBeNull();
    expect(ids(await reopened.read('tx', '听众', 'track'))).toEqual(['2']);
  });

  it('同一类的收藏与云端媒体库各存一份，删掉平台时一起删', async () => {
    const root = await directory();
    const saved = openAccountFavoriteSnapshots(root);
    await saved.record('am', '听众', { kind: 'track', cursor: null }, page(['1'], null));
    await saved.record(
      'am',
      '听众',
      { kind: 'track', cursor: null, library: true },
      page(['2', '1'], null),
    );
    await saved.flush();
    const reopened = openAccountFavoriteSnapshots(root);
    expect(ids(await reopened.read('am', '听众', 'track'))).toEqual(['1']);
    expect(ids(await reopened.read('am', '听众', 'track', true))).toEqual(['2', '1']);
    await reopened.forget(['am']);
    expect(await reopened.read('am', '听众', 'track', true)).toBeNull();
    await reopened.flush();
  });

  it('文件读不出时当作没有存档，下次读全时覆盖', async () => {
    const root = await directory();
    await writeFile(join(root, 'account-favorites.v1.json'), '{');
    const saved = openAccountFavoriteSnapshots(root);
    expect(await saved.read('wy', '听众', 'track')).toBeNull();
    await saved.record('wy', '听众', { kind: 'track', cursor: null }, page(['1'], null));
    await saved.flush();
    expect(ids(await openAccountFavoriteSnapshots(root).read('wy', '听众', 'track'))).toEqual([
      '1',
    ]);
  });
});
