import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { readMusicAbout, readMusicFacts } from '../../../src/server/musicFacts.ts';
import {
  openTrackDetailsStore,
  startTrackDetails,
  type TrackDetailsStore,
} from '../../music/trackDetailsStore.ts';

const OPEN: TrackDetailsStore[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  for (const store of OPEN.splice(0)) store.close();
  for (const dir of DIRECTORIES.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempDir() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'theme-download-details-')));
  DIRECTORIES.push(dir);
  return dir;
}

const SAMPLE = {
  about: readMusicAbout({
    genres: ['摇滚'],
    bpm: 147,
    locale: 'en',
    editions: ['Apple Digital Master'],
    analysis: {
      key: { tonic: 'B', mode: 'minor' },
      endKey: null,
      loudness: -11.2,
      loudnessRange: 6.4,
      truePeak: -0.3,
      traits: { energy: 0.72, acousticness: 0.35 },
      vocals: [{ start: 10, end: 25, level: 0.8 }],
      beats: {
        times: Array.from({ length: 1200 }, (_, i) => Number(((i + 1) * 0.4).toFixed(3))),
        bars: Array.from({ length: 300 }, (_, i) => Number(((i * 4 + 1) * 0.4).toFixed(3))),
      },
    },
    release: { label: 'Rhino', isrc: 'USEE11300195', upc: '603497923175', copyright: '℗ 1976' },
  }),
  facts: readMusicFacts({
    likes: 100,
    staff: [
      { ref: { platform: 'am', id: '9' }, name: 'Don Henley', roles: ['主唱'], group: '演唱' },
    ],
  }),
};

describe('已下载曲目的永久附带资料存储', () => {
  it('按来源标记持久化并在重启后读回，同时剥离在线互动计数', async () => {
    const dir = await tempDir();
    const path = join(dir, 'download-details.v1.sqlite');
    const first = openTrackDetailsStore(path);
    OPEN.push(first);
    const ref = { platform: 'am', id: '635770202' } as const;
    expect(first.get(ref)).toBeNull();
    first.put(ref, SAMPLE);
    first.close();
    OPEN.pop();

    const second = openTrackDetailsStore(path);
    OPEN.push(second);
    const loaded = second.get(ref);
    expect(loaded).toMatchObject({
      about: {
        bpm: 147,
        locale: 'en',
        editions: ['Apple Digital Master'],
        analysis: {
          key: { tonic: 'B', mode: 'minor' },
          traits: { energy: 0.72, acousticness: 0.35 },
        },
      },
      facts: {
        staff: [{ name: 'Don Henley', roles: ['主唱'], group: '演唱' }],
      },
    });
    expect(loaded?.about?.analysis?.beats?.times).toHaveLength(1200);
    expect(loaded?.facts).not.toHaveProperty('likes');
  });

  it('行数据损坏答 null；数据库文件损坏时不覆盖原文件', async () => {
    const dir = await tempDir();
    const path = join(dir, 'download-details.v1.sqlite');
    const store = openTrackDetailsStore(path);
    store.close();
    const db = new DatabaseSync(path);
    try {
      db.prepare('INSERT INTO details (key, data, updated) VALUES (?, ?, ?)').run(
        'am:1',
        '{broken',
        1,
      );
    } finally {
      db.close();
    }
    const reopened = openTrackDetailsStore(path);
    OPEN.push(reopened);
    expect(reopened.get({ platform: 'am', id: '1' })).toBeNull();

    const corruptDir = await tempDir();
    const corrupt = join(corruptDir, 'download-details.v1.sqlite');
    await writeFile(corrupt, 'not-a-sqlite-file', 'utf8');
    const fallback = openTrackDetailsStore(corrupt);
    OPEN.push(fallback);
    fallback.put({ platform: 'am', id: '2' }, SAMPLE);
    expect(fallback.get({ platform: 'am', id: '2' })?.about?.bpm).toBe(147);
    expect(await readFile(corrupt, 'utf8')).toBe('not-a-sqlite-file');
  });

  it('路由处理校验曲目标识与资料内容，合法写入可经 get 读回', async () => {
    const dir = await tempDir();
    const service = startTrackDetails(dir);
    try {
      const ref = { platform: 'am', id: '635770202' } as const;
      expect(service.request('get', { ref })).toEqual({ details: null });
      expect(service.request('put', { ref, details: SAMPLE })).toEqual({ success: true });
      expect(service.request('get', { ref })).toMatchObject({
        details: { about: { bpm: 147 }, facts: { staff: [{ name: 'Don Henley' }] } },
      });
      expect(() => service.request('get', { ref: { platform: 'bad', id: '1' } })).toThrow();
      expect(() =>
        service.request('put', { ref, details: { about: null, facts: null } }),
      ).toThrow();
    } finally {
      service.dispose();
    }
  });
});
