import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startElsewhere } from '../../../src/playback/elsewhere.ts';
import { ELSEWHERE_HIDDEN, ELSEWHERE_SHOWN } from '../../../src/playback/elsewherePref.ts';
import type { MusicStatusRead } from '../../../src/playback/musicStatus.ts';
import { onlineKey } from '../../../src/playback/onlineTracks.ts';
import { PREFERRED_PLATFORM } from '../../../src/playback/preferredPlatform.ts';
import type { MusicPlatform, MusicTrack } from '../../../src/server/musicObjects.ts';
import { BackendRequestError } from '../../../src/server/backendConnection.ts';
import { ableSources, noMatches, searchClient } from '../../fixtures/elsewhere.ts';
import { musicAlbum, musicArtist, musicStatusRead, musicTrack } from '../../fixtures/music.ts';

const on = (platform: MusicPlatform, patch: Partial<MusicTrack> = {}) =>
  musicTrack(`${platform}-1`, { title: '晴天', ...patch, ref: { platform, id: `${platform}-1` } });
const song = musicTrack('1', { title: '晴天', access: 'unavailable' });

function setup(
  catalog: Partial<Record<MusicPlatform, readonly MusicTrack[] | 'fail'>>,
  read: MusicStatusRead = musicStatusRead(ableSources('wy', 'tx', 'am')),
  matches = noMatches(),
) {
  const store = createStore();
  const state = atom(read);
  const { client, asked } = searchClient(({ platform }) => {
    const items = catalog[platform] ?? [];
    if (items === 'fail') throw new Error('断了');
    return items;
  });
  const service = startElsewhere(store, { client, matches, status: { state } });
  const found = () => store.get(service.found).get(onlineKey(song.ref));
  return { store, state, service, asked, found };
}

const settled = () => new Promise((done) => setTimeout(done, 0));

describe('在别的平台上找同一首', () => {
  it('按平台次序找，找到一家就停；首选平台排在最前，换了首选平台重新找', async () => {
    const { store, service, asked, found } = setup({ tx: [on('tx')], am: [on('am')] });
    service.want(song);
    await settled();
    expect(found()?.ref.platform).toBe('tx');
    expect(asked.map(({ platform }) => platform)).toEqual(['tx']);

    PREFERRED_PLATFORM.set(store, 'am', null);
    await settled();
    expect(found()?.ref.platform).toBe('am');
  });

  it('跳过没有同一首、同样无版权与查找失败的平台', async () => {
    const other = on('tx', { title: '晴天 (Live)' });
    const { service, found } = setup({ tx: [other], am: [on('am')] });
    service.want(song);
    await settled();
    expect(found()?.ref.platform).toBe('am');

    for (const tx of [[on('tx', { access: 'unavailable' as const })], 'fail' as const]) {
      const next = setup({ tx, am: [on('am')] });
      next.service.want(song);
      await settled();
      expect(next.found()?.ref.platform).toBe('am');
    }
  });

  it('不找自己的平台、视频平台、不能用的平台和没有专辑页的平台', () => {
    const [able] = ableSources('wy');
    const { service } = setup(
      {},
      musicStatusRead([
        ...ableSources('wy', 'tx'),
        { ...able!, platform: 'kg', unavailable: 'authentication' },
        {
          ...able!,
          platform: 'bl',
          capabilities: { ...able!.capabilities, videos: true as const },
        },
        { ...able!, platform: 'kw', capabilities: { ...able!.capabilities, lists: [] } },
      ]),
    );
    expect(service.platforms('wy')).toEqual(['tx']);
    expect(service.platforms('tx')).toEqual(['wy']);
  });

  it('行先显示、平台状态后到：状态到了再找', async () => {
    const { store, state, service, asked, found } = setup(
      { tx: [on('tx')] },
      { status: 'unknown' },
    );
    service.want(song);
    await settled();
    expect(asked).toEqual([]);
    store.set(state, musicStatusRead(ableSources('wy', 'tx')));
    await settled();
    expect(found()?.ref.platform).toBe('tx');
  });

  it('同时要同一首时只请求一次；失败的下次重找', async () => {
    const { service, asked } = setup({ tx: [], am: 'fail' });
    await expect(
      Promise.all([service.find(song, 'tx'), service.find(song, 'tx')]),
    ).resolves.toEqual([null, null]);
    expect(asked.map(({ platform }) => platform)).toEqual(['tx']);
    await expect(service.find(song, 'am')).rejects.toThrow();
    await expect(service.find(song, 'am')).rejects.toThrow();
    expect(asked.map(({ platform }) => platform)).toEqual(['tx', 'am', 'am']);
  });

  it('那边的曲名是译名时，艺人相同、时长几乎一样的算同一首，只认搜到的前三条', async () => {
    const meaning = musicTrack('1', { title: '너의 의미', durationMs: 197_000 });
    const translated = on('tx', { title: 'Meaning of You', durationMs: 196_200 });
    const others = ['밤편지', '팔레트', '금요일에 만나요'].map((title) =>
      musicTrack(title, { title, ref: { platform: 'tx', id: title } }),
    );
    const find = (tx: readonly MusicTrack[]) => setup({ tx }).service.find(meaning, 'tx');
    await expect(find([...others.slice(1), translated])).resolves.toMatchObject(translated);
    await expect(find([...others, translated])).resolves.toBeNull();
    await expect(find([{ ...translated, durationMs: 195_000 }])).resolves.toBeNull();
    await expect(find([{ ...translated, title: '1989' }])).resolves.toBeNull();
  });

  it('最多同时找两首；排队时行已离开的不再找', async () => {
    let open = () => {};
    const gate = new Promise<readonly unknown[]>((done) => {
      open = () => done([]);
    });
    const { client, asked } = searchClient(() => gate);
    const state = atom<MusicStatusRead>(musicStatusRead(ableSources('wy', 'tx')));
    const service = startElsewhere(createStore(), {
      client,
      matches: noMatches(),
      status: { state },
    });
    const rows = ['1', '2', '3', '4'].map((id) => musicTrack(id, { access: 'unavailable' }));
    const release = rows.map((track) => service.want(track));
    await settled();
    expect(asked).toHaveLength(2);
    release[3]!();
    open();
    await settled();
    expect(asked).toHaveLength(3);
  });

  it('关掉后不列出别家的内容，打开后重新找；不列的平台跳过，用户主动查找仍包括它们', async () => {
    const { store, service, found } = setup({ tx: [on('tx')], am: [on('am')] });
    ELSEWHERE_SHOWN.set(store, false, null);
    service.want(song);
    await settled();
    expect(found()).toBeUndefined();
    expect(service.listed('wy')).toEqual([]);

    ELSEWHERE_HIDDEN.set(store, ['tx'], null);
    ELSEWHERE_SHOWN.set(store, true, null);
    await settled();
    expect(found()?.ref.platform).toBe('am');
    expect(service.listed('wy')).toEqual(['am']);
    expect(service.platforms('wy')).toEqual(['tx', 'am']);
  });

  it('视频平台的曲目不到别的平台上找', () => {
    const [able] = ableSources('bl');
    const videos = { ...able!, capabilities: { ...able!.capabilities, videos: true as const } };
    const { service } = setup({}, musicStatusRead([...ableSources('wy', 'tx'), videos]));
    expect(service.platforms('bl')).toEqual([]);
  });
});

describe('核对候选是不是真的没有', () => {
  const candidates = ['甲', '乙', '丙', '丁'].map((title) =>
    musicTrack(title, { title, ref: { platform: 'tx', id: title } }),
  );
  const never = new AbortController().signal;
  const titles = (rows: readonly { readonly title: string }[]) => rows.map(({ title }) => title);

  it('那里有的去掉，无版权的算没有；凑够就停', async () => {
    const own = [
      musicTrack('1', { title: '甲' }),
      musicTrack('2', { title: '乙', access: 'unavailable' }),
    ];
    const all = setup({ wy: own });
    expect(titles(await all.service.lacking(candidates, 'wy', 5, never))).toEqual([
      '乙',
      '丙',
      '丁',
    ]);
    const some = setup({ wy: own });
    expect(titles(await some.service.lacking(candidates, 'wy', 1, never))).toEqual(['乙']);
    expect(some.asked).toHaveLength(2);
  });

  it('查找失败不当成没有', async () => {
    const { service } = setup({ wy: 'fail' });
    await expect(service.lacking(candidates, 'wy', 5, never)).rejects.toThrow();
  });

  it('平台提示请求频繁后不再接着核对，过一分钟才继续', async () => {
    const { client, asked } = searchClient(() => {
      throw new BackendRequestError(400, {
        protocol: 1,
        success: false,
        error: { code: 'rate-limited', message: '请求过于频繁' },
      });
    });
    const state = atom(musicStatusRead(ableSources('wy', 'tx')));
    const service = startElsewhere(createStore(), {
      client,
      matches: noMatches(),
      status: { state },
    });
    const now = vi.spyOn(Date, 'now');
    onTestFinished(() => now.mockRestore());
    now.mockReturnValue(0);
    await expect(service.lacking(candidates, 'wy', 5, never)).rejects.toThrow();
    const sent = asked.length;
    expect(sent).toBeLessThan(candidates.length);
    await expect(service.find(candidates[3]!, 'wy')).rejects.toThrow();
    expect(asked).toHaveLength(sent);
    now.mockReturnValue(60_000);
    await expect(service.find(candidates[3]!, 'wy')).rejects.toThrow();
    expect(asked).toHaveLength(sent + 1);
  });
});

describe('只靠别名对上的艺人', () => {
  const REAL = { platform: 'wy', id: 'real' } as const;
  const FAKE = { platform: 'wy', id: 'fake' } as const;
  const state = atom(musicStatusRead(ableSources('wy', 'am')));

  it('按本名找不到时换别名再找：平台可能只按别名收录', async () => {
    const ref = { platform: 'am', id: '1' } as const;
    const named = [{ ref: null, name: 'RD-Sounds' }];
    const { client, asked } = searchClient(({ kind, query }) => {
      // 网易云上叫 RD-Sounds 的就是凋叶棕
      if (kind === 'artist')
        return [musicArtist('real', { ref: REAL, name: '凋叶棕', aliases: ['RD-Sounds'] })];
      if (query !== '化 RD-Sounds') return [];
      return kind === 'track'
        ? [musicTrack('1', { ref, title: '化', artists: named })]
        : [musicAlbum('1', { ref, title: '化', artists: named })];
    });
    const service = startElsewhere(createStore(), {
      client,
      matches: noMatches(),
      status: { state },
    });
    const artists = [{ ref: REAL, name: '凋叶棕', aliases: ['RD-Sounds'] }];
    await expect(
      service.find(musicTrack('2', { title: '化', artists }), 'am'),
    ).resolves.toMatchObject({ title: '化' });
    await expect(
      service.findAlbum(musicAlbum('2', { title: '化', artists }), 'am'),
    ).resolves.toMatchObject({ title: '化' });
    expect(asked.filter(({ kind }) => kind === 'track').map(({ query }) => query)).toEqual([
      '化 凋叶棕',
      '化 RD-Sounds',
    ]);
  });

  it('把别人的名字填成别名的账号不算；真名后面缀符号的也不算', async () => {
    const jay = [{ ref: null, name: '周杰伦' }];
    const wanted = musicTrack('1', {
      ref: { platform: 'am', id: '1' },
      title: '晴天',
      artists: jay,
    });
    const uploads = [
      { ref: FAKE, name: 'Jay', aliases: ['周杰伦', '林俊杰'] },
      { ref: FAKE, name: '周杰伦♚' },
      { ref: FAKE, name: '周杰伦.' },
    ];
    const { client } = searchClient(({ kind }) =>
      kind === 'artist'
        ? [
            musicArtist('real', { ref: REAL, name: '周杰伦', aliases: ['Jay Chou'] }),
            musicArtist('fake', { ref: FAKE, name: 'Jay', aliases: ['周杰伦', '林俊杰'] }),
          ]
        : uploads.map((artist, id) => musicTrack(String(id), { title: '晴天', artists: [artist] })),
    );
    const service = startElsewhere(createStore(), {
      client,
      matches: noMatches(),
      status: { state },
    });
    await expect(service.find(wanted, 'wy')).resolves.toBeNull();
  });
});

describe('补进页面的内容', () => {
  it('取全了的不重取，离开时没取完的不记，失败的与有平台没查完的下次重取', async () => {
    const { store, service } = setup({});
    const rows = { tracks: [on('tx')] };
    const load = vi.fn(async () => rows);
    service.fill('搜索', load)();
    await settled();
    expect(store.get(service.fills).get('搜索')).toBeUndefined();

    load.mockRejectedValueOnce(new Error('断了'));
    service.fill('搜索', load);
    await settled();
    service.fill('搜索', load);
    await settled();
    expect(store.get(service.fills).get('搜索')).toEqual(rows);
    service.fill('搜索', load);
    expect(load).toHaveBeenCalledTimes(3);

    const some = vi.fn(async () => ({ ...rows, partial: some.mock.calls.length < 2 }));
    for (let visit = 0; visit < 3; visit += 1) {
      service.fill('艺人', some);
      await settled();
    }
    expect(some).toHaveBeenCalledTimes(2);
  });
});
