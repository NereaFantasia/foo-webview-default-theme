import { describe, expect, it } from 'vitest';
import type { LyricsQuery } from '../../../../src/lyrics/online/lyricsSource.ts';
import { createTtmlDbSource } from '../../../../src/lyrics/online/ttmlDb.ts';
import { installLyricsHttp, type LyricsReply } from '../../../fixtures/lyricsHttp.ts';

const BASE = 'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main';
const INDEX = `${BASE}/metadata/raw-lyrics-index.jsonl`;

const query: LyricsQuery = {
  title: 'アイドル',
  artists: ['YOASOBI'],
  album: 'アイドル',
  albumArtists: [],
  durationMs: 213_000,
};

const line = (file: string, metadata: Record<string, string[]>) =>
  JSON.stringify({ metadata: Object.entries(metadata), rawLyricFile: file });

const idol = { musicName: ['アイドル', 'Idol'], artists: ['YOASOBI'], album: ['アイドル'] };

const INDEX_TEXT = [
  line('1689089845000-1-old.ttml', { ...idol, ncmMusicId: ['2048982668'] }),
  line('1689318244000-1-new.ttml', { ...idol, ncmMusicId: ['2048982668'] }),
  line('1700000000000-2-a.ttml', {
    musicName: ['夜に駆ける'],
    artists: ['YOASOBI'],
    qqMusicId: ['003yoru'],
  }),
  line('1700000000000-3-b.ttml', { artists: ['缺曲名'] }),
  '不是 JSON 的行',
].join('\n');

function setup(index: LyricsReply = { body: INDEX_TEXT }) {
  const http = installLyricsHttp({
    [INDEX]: index,
    [`${BASE}/raw-lyrics/1689318244000-1-new.ttml`]: { body: '[00:01.00]無敵の笑顔で' },
  });
  return { http, source: createTtmlDbSource(http.host) };
}

describe('AMLL TTML DB 来源', () => {
  it('关键词跨曲名、别名与艺人匹配，不受当前曲目匹配门槛限制', async () => {
    const { source } = setup();
    const found = await source.search({
      ...query,
      title: '其他曲目',
      artists: [],
      keywords: 'yoasobi Idol',
    });
    expect(found).toMatchObject([{ ref: '1689318244000-1-new.ttml', title: 'Idol' }]);
    expect(found).toHaveLength(1);
    expect(await source.search({ ...query, keywords: '不存在的词' })).toEqual([]);
  });
  it('网易云与 QQ 音乐在线曲目先按 ID 找，候选写查询的曲名；库里没标这个 ID 时照旧按名字匹配', async () => {
    const { source } = setup();
    const byId = await source.search({ ...query, title: 'Idol (Live)', neteaseId: '2048982668' });
    expect(byId).toEqual([
      {
        source: 'ttmlDb',
        ref: '1689318244000-1-new.ttml',
        title: 'Idol (Live)',
        artists: ['YOASOBI'],
        album: 'アイドル',
        durationMs: 213_000,
      },
    ]);
    const byQqId = await source.search({ ...query, title: '向夜晚奔去', qqId: '003yoru' });
    expect(byQqId).toMatchObject([{ ref: '1700000000000-2-a.ttml', title: '向夜晚奔去' }]);
    const unknown = await source.search({ ...query, neteaseId: '1' });
    expect(unknown === 'failed' ? unknown : unknown[0]?.ref).toBe('1689318244000-1-new.ttml');
  });

  it('同一首的多次提交只留最新的一份，按匹配分排；按别名也能对上，曲名取对得最好的那个', async () => {
    const { source } = setup();
    const found = await source.search(query);
    // 同艺人的另一首只有艺人对得上，排在后面，由调度按门槛挡掉。
    expect(found === 'failed' ? found : found.map((item) => item.ref)).toEqual([
      '1689318244000-1-new.ttml',
      '1700000000000-2-a.ttml',
    ]);
    expect(found === 'failed' ? found : found[0]).toEqual({
      source: 'ttmlDb',
      ref: '1689318244000-1-new.ttml',
      title: 'アイドル',
      artists: ['YOASOBI'],
      album: 'アイドル',
      durationMs: 0,
    });
    const english = await source.search({ ...query, title: 'Idol' });
    expect(english === 'failed' ? english : english[0]).toMatchObject({
      ref: '1689318244000-1-new.ttml',
      title: 'Idol',
    });
  });

  describe('按 Apple 曲目 ID 补认', () => {
    const spring = { ...query, title: 'Haruyokoi', artists: ['Ayumi Hamasaki'], album: '' };
    const titled = (name: string, ids: string[]) => ({
      musicName: [name],
      artists: ['浜崎あゆみ'],
      appleMusicId: ids,
    });
    const APPLE_INDEX = [
      line('1600000000000-1-old.ttml', {
        ...titled('春よ、来い', ['11', '12']),
        ncmMusicId: ['1'],
      }),
      line('1700000000000-1-new.ttml', { ...titled('春よ、来い', ['12']), ncmMusicId: ['2'] }),
      line('1650000000000-1-other.ttml', titled('SEASONS', ['30'])),
    ].join('\n');

    function setupApple(identify: () => Promise<readonly string[]>) {
      const http = installLyricsHttp({ [INDEX]: { body: APPLE_INDEX } });
      let asked = 0;
      const source = createTtmlDbSource(http.host, () => {
        asked += 1;
        return identify();
      });
      return { source, asked: () => asked };
    }

    it('标签是罗马字、按名字找不到时用 ID 认出，几份都标了同一个 ID 时取最新的', async () => {
      const { source } = setupApple(() => Promise.resolve(['12', '99']));
      expect(await source.search(spring)).toEqual([
        {
          source: 'ttmlDb',
          ref: '1700000000000-1-new.ttml',
          title: 'Haruyokoi',
          artists: ['Ayumi Hamasaki'],
          album: '',
          durationMs: 213_000,
        },
      ]);
    });

    it('按名字找得到或手动搜索时不查 ID', async () => {
      const { source, asked } = setupApple(() => Promise.resolve(['12']));
      const named = { ...spring, title: 'SEASONS', artists: ['浜崎あゆみ'] };
      expect(await source.search(named)).toMatchObject([
        { ref: '1650000000000-1-other.ttml' },
        {},
        {},
      ]);
      await source.search({ ...spring, keywords: 'seasons' });
      expect(asked()).toBe(0);
    });

    it('查 ID 失败时答失败，不当作没有歌词；没有认出时照旧', async () => {
      const failing = setupApple(() => Promise.reject(new Error('断网')));
      expect(await failing.source.search(spring)).toBe('failed');
      const unknown = setupApple(() => Promise.resolve([]));
      expect(await unknown.source.search(spring)).toEqual([]);
    });
  });

  it('索引只取一次，之后的搜索都用它', async () => {
    const { http, source } = setup();
    await source.search(query);
    await source.search({ ...query, title: '夜に駆ける' });
    expect(http.requests().filter((request) => request.url.href === INDEX)).toHaveLength(1);
  });

  it('索引没取到时答失败，下一次搜索重新取', async () => {
    const { http, source } = setup({ status: 500, body: '' });
    expect(await source.search(query)).toBe('failed');
    expect(await source.search(query)).toBe('failed');
    expect(http.requests()).toHaveLength(2);
  });

  it('取词按文件名到 raw-lyrics 下取；文件不在答没有', async () => {
    const { source } = setup();
    const [hit] = await source.search(query).then((found) => (found === 'failed' ? [] : found));
    if (!hit) throw new Error('没有候选');
    // TTML 解析要 DOMParser，单测环境没有；这里用 LRC 正文只验证取词的路径。
    expect(await source.fetch(hit)).toMatchObject({ kind: 'synced' });
    expect(await source.fetch({ ...hit, ref: 'gone.ttml' })).toBe('missing');
  });

  it('索引很大时分段匹配，途中别的任务插得进来（切歌动画不卡）；切走后中止的搜索答失败', async () => {
    const many = Array.from({ length: 6000 }, (_, k) =>
      line(`1700000000000-${k}-x.ttml`, { musicName: [`第 ${k} 首歌`], artists: [`艺人 ${k}`] }),
    ).join('\n');
    const { source } = setup({ body: many });
    // 先把索引取回来，下面量的只是匹配
    await source.search(query);
    const order: string[] = [];
    const controller = new AbortController();
    const searching = source.search(query, controller.signal).then((found) => {
      order.push('search');
      return found;
    });
    setTimeout(() => {
      order.push('other');
      controller.abort();
    }, 0);
    expect(await searching).toBe('failed');
    expect(order).toEqual(['other', 'search']);
  });
});
