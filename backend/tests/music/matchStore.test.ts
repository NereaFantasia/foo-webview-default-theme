import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished } from 'vitest';
import { openMatchStore } from '../../music/matchStore.ts';
import { MUSIC_MATCH_FOUND_SINCE, type MusicMatchRequest } from '../../../src/server/musicMatch.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOTHING = { known: false };

async function setup(content?: string) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-matches-')));
  const path = join(directory, 'matches.sqlite');
  if (content !== undefined) await writeFile(path, content);
  const clock = { now: Date.parse('2026-12-30') };
  const open = () => {
    const store = openMatchStore(path, () => clock.now);
    onTestFinished(async () => {
      store.close();
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    });
    return store;
  };
  return { clock, path, open, store: open() };
}

const song: MusicMatchRequest = {
  kind: 'track',
  ref: { platform: 'wy', id: '1' },
  platform: 'tx',
};

it('有对应的留 30 天，没有的留 3 天，刚发行的没有只留 1 天；重开后还在', async () => {
  const { clock, open, store } = await setup();
  expect(store.get(song)).toEqual(NOTHING);
  const album = { ...song, kind: 'album' } as const;
  const fresh = { ...song, platform: 'am' } as const;
  store.put({ ...song, id: 'a', recent: true });
  store.put({ ...album, id: null, recent: false });
  store.put({ ...fresh, id: null, recent: true });

  clock.now += DAY - 1;
  const again = open();
  expect(again.get(song)).toEqual({ known: true, id: 'a' });
  expect(again.get(album)).toEqual({ known: true, id: null });
  expect(again.get(fresh)).toEqual({ known: true, id: null });
  clock.now += 1;
  expect(again.get(fresh)).toEqual(NOTHING);
  expect(again.get(album)).toEqual({ known: true, id: null });
  clock.now += 2 * DAY;
  expect(again.get(album)).toEqual(NOTHING);
  expect(again.get(song)).toEqual({ known: true, id: 'a' });
  clock.now += 27 * DAY;
  expect(again.get(song)).toEqual(NOTHING);
});

it('判定规则升版后，以前找到的照用，「没有」的重新核对', async () => {
  const { path, store } = await setup();
  const other = { ...song, platform: 'am' } as const;
  store.put({ ...song, id: 'a', recent: false });
  store.put({ ...other, id: null, recent: false });
  const db = new DatabaseSync(path);
  const age = (rules: number) =>
    db.prepare('UPDATE matches SET key = json_set(key, ?, ?)').run('$[0]', BigInt(rules));
  age(MUSIC_MATCH_FOUND_SINCE);
  expect(store.get(song)).toEqual({ known: true, id: 'a' });
  expect(store.get(other)).toEqual(NOTHING);
  age(MUSIC_MATCH_FOUND_SINCE - 1);
  expect(store.get(song)).toEqual(NOTHING);
  db.close();
});

it('删掉一个平台时，两个方向的结论都删；清空后占用归零', async () => {
  const { store } = await setup();
  const back = { ...song, ref: { platform: 'tx', id: '9' }, platform: 'am' } as const;
  const other = { ...song, platform: 'am' } as const;
  for (const input of [song, back, other]) store.put({ ...input, id: 'x', recent: false });
  store.remove(['tx']);
  expect([song, back, other].map((input) => store.get(input).known)).toEqual([false, false, true]);
  expect(store.stats().bytes).toBeGreaterThan(0);
  store.clear();
  expect(store.stats()).toEqual({ count: 0, bytes: 0 });
});

it('文件损坏时照常能用', async () => {
  const { store } = await setup('不是数据库');
  expect(store.get(song)).toEqual(NOTHING);
  store.put({ ...song, id: 'a', recent: false });
  expect(store.get(song)).toEqual({ known: true, id: 'a' });
});
