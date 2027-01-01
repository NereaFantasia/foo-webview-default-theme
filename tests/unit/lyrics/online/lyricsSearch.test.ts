import type { LyricLine } from '@applemusic-like-lyrics/core';
import { describe, expect, it } from 'vitest';
import {
  pickLyrics,
  searchOnline,
  searchSource,
  type FoundLyrics,
} from '../../../../src/lyrics/online/lyricsSearch.ts';
import type {
  LyricsCandidate,
  LyricsFetchResult,
  LyricsQuery,
  LyricsSource,
  LyricsSourceId,
} from '../../../../src/lyrics/online/lyricsSource.ts';
import type { LyricsContent } from '../../../../src/lyrics/lyricsText.ts';

const query: LyricsQuery = {
  title: '晴天',
  artists: ['周杰伦'],
  album: '叶惠美',
  albumArtists: [],
  durationMs: 269_000,
};

const line = (words: string[], translatedLyric = ''): LyricLine => ({
  words: words.map((word, index) => ({ startTime: index * 100, endTime: index * 100 + 100, word })),
  translatedLyric,
  romanLyric: '',
  startTime: 0,
  endTime: words.length * 100,
  isBG: false,
  isDuet: false,
});

const WORD: LyricsContent = { kind: 'synced', lines: [line(['故事', '的'])] };
const LINE: LyricsContent = { kind: 'synced', lines: [line(['故事的小黄花'])] };
const LINE_TRANSLATED: LyricsContent = {
  kind: 'synced',
  lines: [line(['故事的小黄花'], 'little flower')],
};
const WORD_CENSORED: LyricsContent = { kind: 'synced', lines: [line(['f**k', 'it'])] };
const FOREIGN_WORD: LyricsContent = { kind: 'synced', lines: [line(['Little ', 'flower'])] };
const FOREIGN_WORD_TRANSLATED: LyricsContent = {
  kind: 'synced',
  lines: [line(['Little ', 'flower'], '小黄花')],
};
const FOREIGN_LINE_TRANSLATED: LyricsContent = {
  kind: 'synced',
  lines: [line(['Little flower'], '小黄花')],
};
const OTHER_LINE_TRANSLATED: LyricsContent = {
  kind: 'synced',
  lines: [line(['Another take'], '另一版')],
};
const PLAIN: LyricsContent = { kind: 'plain', lines: ['故事的小黄花'] };

const candidate = (
  source: LyricsSourceId,
  ref: string,
  fields: Partial<LyricsCandidate> = {},
): LyricsCandidate => ({
  source,
  ref,
  title: '晴天',
  artists: ['周杰伦'],
  album: '叶惠美',
  durationMs: 269_000,
  ...fields,
});

/** 照脚本应答的来源：`fetched` 按 ref 给取词结果，`calls` 记下问过几次。 */
function fakeSource(
  id: LyricsSourceId,
  found: readonly LyricsCandidate[] | 'failed' | Error,
  fetched: Readonly<Record<string, LyricsFetchResult>> = {},
) {
  const calls: { search: number; fetch: string[] } = { search: 0, fetch: [] };
  const source: LyricsSource = {
    id,
    async search() {
      calls.search += 1;
      if (found instanceof Error) throw found;
      return found;
    },
    async fetch(item) {
      calls.fetch.push(item.ref);
      return fetched[item.ref] ?? 'missing';
    },
  };
  return { source, calls };
}

const found = (
  source: LyricsSourceId,
  content: LyricsContent,
  level: FoundLyrics['match']['level'] = 'perfect',
): FoundLyrics => ({
  content,
  source,
  candidate: candidate(source, source),
  match: { level, points: 22 },
});

describe('在一家里找', () => {
  it('取最像的那条；它答没有时换下一条，最多试两条', async () => {
    const { source, calls } = fakeSource(
      'netease',
      [
        candidate('netease', 'cover', { artists: ['某翻唱'] }),
        candidate('netease', 'a'),
        candidate('netease', 'b'),
        candidate('netease', 'c'),
      ],
      { c: LINE },
    );
    expect(await searchSource(source, query, 'high')).toBe('missing');
    expect(calls.fetch).toEqual(['a', 'b']);
  });

  it('候选自带全文时不再取词', async () => {
    const { source, calls } = fakeSource('lrclib', [candidate('lrclib', 'a', { content: LINE })]);
    expect(await searchSource(source, query, 'high')).toMatchObject({
      source: 'lrclib',
      content: LINE,
      match: { level: 'perfect' },
    });
    expect(calls.fetch).toEqual([]);
  });

  it('搜索失败、取词失败与抛错都答失败', async () => {
    expect(await searchSource(fakeSource('kugou', 'failed').source, query, 'high')).toBe('failed');
    const broken = fakeSource('kugou', [candidate('kugou', 'a')], { a: 'failed' });
    expect(await searchSource(broken.source, query, 'high')).toBe('failed');
    expect(await searchSource(fakeSource('kugou', new Error('x')).source, query, 'high')).toBe(
      'failed',
    );
  });
});

describe('按关键词搜的来源', () => {
  function keywordSource(hits: (query: LyricsQuery) => readonly LyricsCandidate[] | 'failed') {
    const asked: string[] = [];
    const source: LyricsSource = {
      id: 'qq',
      byKeywords: true,
      async search(wanted) {
        asked.push([wanted.title, ...wanted.artists].join('/'));
        return hits(wanted);
      },
      async fetch() {
        return LINE;
      },
    };
    return { source, asked };
  }
  const noted: LyricsQuery = { ...query, title: '晴天 (feat. 某人)' };

  it('没有过门槛的候选时去掉曲名里的说明再搜，仍没有再去掉艺人；候选与原来的查询比', async () => {
    const { source, asked } = keywordSource((wanted) =>
      wanted.artists.length ? [] : [candidate('qq', 'a')],
    );
    expect(await searchSource(source, noted, 'high')).toMatchObject({ candidate: { ref: 'a' } });
    expect(asked).toEqual(['晴天 (feat. 某人)/周杰伦', '晴天/周杰伦', '晴天']);
    const cover = keywordSource(() => [
      candidate('qq', 'cover', { artists: ['某翻唱'], album: '' }),
    ]);
    expect(await searchSource(cover.source, query, 'high')).toBe('missing');
  });

  it('第一次就有过门槛的候选，或请求失败时不再搜', async () => {
    const hit = keywordSource(() => [candidate('qq', 'a')]);
    await searchSource(hit.source, noted, 'high');
    expect(hit.asked).toHaveLength(1);
    const down = keywordSource(() => 'failed');
    expect(await searchSource(down.source, noted, 'high')).toBe('failed');
    expect(down.asked).toHaveLength(1);
  });
});

describe('外文歌要译文', () => {
  const options = { mode: 'sequential', minimum: 'high', translated: true } as const;
  const having = (id: LyricsSourceId, content: LyricsContent, untranslated?: true) => {
    const fake = fakeSource(id, [candidate(id, id, { content })]);
    return { ...fake, source: { ...fake.source, ...(untranslated ? { untranslated } : {}) } };
  };

  it('没有译文的逐字词继续问后面的来源，把别家的译文配上来；跳过从不带译文的来源', async () => {
    const kugou = having('kugou', FOREIGN_WORD);
    const lrclib = having('lrclib', LINE, true);
    const netease = having('netease', FOREIGN_LINE_TRANSLATED);
    const qq = having('qq', FOREIGN_WORD_TRANSLATED);
    const result = await searchOnline(
      query,
      [kugou.source, lrclib.source, netease.source, qq.source],
      options,
    );
    expect(result).toMatchObject({ source: 'kugou', content: FOREIGN_WORD_TRANSLATED });
    expect([lrclib.calls.search, netease.calls.search, qq.calls.search]).toEqual([0, 1, 0]);
  });

  it('译文配不上时带译文的逐行词优先，再问后面有没有带译文的逐字词；都没有译文时仍用逐字词', async () => {
    const kugou = having('kugou', FOREIGN_WORD);
    const netease = having('netease', OTHER_LINE_TRANSLATED);
    expect(await searchOnline(query, [kugou.source, netease.source], options)).toMatchObject({
      source: 'netease',
    });
    const qq = having('qq', FOREIGN_WORD_TRANSLATED);
    expect(
      await searchOnline(query, [kugou.source, netease.source, qq.source], options),
    ).toMatchObject({ source: 'kugou', content: FOREIGN_WORD_TRANSLATED });
    const plainLine = having('netease', { kind: 'synced', lines: [line(['Little flower'])] });
    expect(await searchOnline(query, [plainLine.source, kugou.source], options)).toMatchObject({
      source: 'kugou',
    });
  });

  it('中文歌、不要译文与逐行排在逐字前面时照原来的规则', async () => {
    const netease = having('netease', FOREIGN_LINE_TRANSLATED);
    const chinese = having('kugou', WORD);
    await searchOnline(query, [chinese.source, netease.source], options);
    const foreign = having('kugou', FOREIGN_WORD);
    await searchOnline(query, [foreign.source, netease.source], { ...options, translated: false });
    expect(netease.calls.search).toBe(0);
    const lineFirst = ['local', 'line', 'word', 'plain'] as const;
    expect(
      pickLyrics(
        [found('kugou', FOREIGN_WORD_TRANSLATED), found('lrclib', LINE)],
        ['kugou', 'lrclib'],
        lineFirst,
        true,
      )?.source,
    ).toBe('lrclib');
  });
});

describe('几家都取到时', () => {
  const order: LyricsSourceId[] = ['lrclib', 'netease', 'kugou', 'ttmlDb', 'lrcmux'];

  it('逐字优先于逐行，逐行优先于纯文本', () => {
    const picked = pickLyrics(
      [found('lrclib', PLAIN), found('netease', LINE), found('kugou', WORD)],
      order,
    );
    expect(picked?.source).toBe('kugou');
  });

  it('类别顺序优先于屏蔽字数量', () => {
    expect(pickLyrics([found('kugou', WORD_CENSORED), found('netease', LINE)], order)?.source).toBe(
      'kugou',
    );
  });

  it('同步程度相同时带译文的优先；再相同按来源顺序', () => {
    expect(
      pickLyrics([found('lrclib', LINE), found('netease', LINE_TRANSLATED)], order)?.source,
    ).toBe('netease');
    expect(pickLyrics([found('netease', LINE), found('lrclib', LINE)], order)?.source).toBe(
      'lrclib',
    );
  });

  it('只在与最高档相差一档以内的里挑：差两档的逐字词不要', () => {
    expect(
      pickLyrics([found('netease', LINE, 'perfect'), found('kugou', WORD, 'veryHigh')], order)
        ?.source,
    ).toBe('kugou');
    expect(
      pickLyrics([found('netease', LINE, 'perfect'), found('kugou', WORD, 'high')], order)?.source,
    ).toBe('netease');
  });
});

describe('在几家里找', () => {
  for (const mode of ['parallel', 'sequential'] as const) {
    it(`${mode} 开始前已中止时不调用任何来源或备选`, async () => {
      const controller = new AbortController();
      controller.abort();
      const primary = fakeSource('lrclib', []);
      const backup = fakeSource('lrcmux', []);
      expect(
        await searchOnline(query, [primary.source], {
          mode,
          minimum: 'high',
          signal: controller.signal,
          fallbacks: [backup.source],
        }),
      ).toBeNull();
      expect([primary.calls.search, backup.calls.search]).toEqual([0, 0]);
    });

    it(`${mode} 搜索结束前中止时不下载候选，也不调用备选`, async () => {
      const controller = new AbortController();
      const primary = fakeSource('kugou', [], { a: WORD });
      primary.source.search = async () => {
        controller.abort();
        return [candidate('kugou', 'a')];
      };
      const backup = fakeSource('lrcmux', []);
      expect(
        await searchOnline(query, [primary.source], {
          mode,
          minimum: 'high',
          signal: controller.signal,
          fallbacks: [backup.source],
        }),
      ).toBeNull();
      expect(primary.calls.fetch).toEqual([]);
      expect(backup.calls.search).toBe(0);
    });
  }

  it('首条候选下载期间中止时，不再下载第二条', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const source: LyricsSource = {
      id: 'kugou',
      async search() {
        return [candidate('kugou', 'a'), candidate('kugou', 'b')];
      },
      async fetch(item) {
        calls.push(item.ref);
        controller.abort();
        return 'missing';
      },
    };
    expect(
      await searchOnline(query, [source], {
        mode: 'parallel',
        minimum: 'high',
        signal: controller.signal,
      }),
    ).toBeNull();
    expect(calls).toEqual(['a']);
  });

  it('中止后才到的歌词不交给调用方', async () => {
    const controller = new AbortController();
    const primary = fakeSource('netease', [candidate('netease', 'a')]);
    primary.source.fetch = async () => {
      controller.abort();
      return WORD;
    };
    expect(
      await searchOnline(query, [primary.source], {
        mode: 'parallel',
        minimum: 'high',
        signal: controller.signal,
      }),
    ).toBeNull();
  });

  it('同时问所有来源，取最好的一份', async () => {
    const lrclib = fakeSource('lrclib', [candidate('lrclib', 'a', { content: LINE })]);
    const kugou = fakeSource('kugou', [candidate('kugou', 'k')], { k: WORD });
    const result = await searchOnline(query, [lrclib.source, kugou.source], {
      mode: 'parallel',
      minimum: 'high',
    });
    expect(result).toMatchObject({ source: 'kugou', content: WORD });
  });

  it('按顺序问时，取到没有屏蔽字的逐字词就停；逐行的不算够好', async () => {
    const lrclib = fakeSource('lrclib', [candidate('lrclib', 'a', { content: LINE })]);
    const kugou = fakeSource('kugou', [candidate('kugou', 'k')], { k: WORD });
    const lrcmux = fakeSource('lrcmux', [candidate('lrcmux', 'm', { content: WORD })]);
    const result = await searchOnline(query, [lrclib.source, kugou.source, lrcmux.source], {
      mode: 'sequential',
      minimum: 'high',
    });
    expect(result).toMatchObject({ source: 'kugou' });
    expect([lrclib.calls.search, kugou.calls.search, lrcmux.calls.search]).toEqual([1, 1, 0]);
  });

  it('都没取到：全部失败答失败，都明确没有答没有，有的没问到答不完整', async () => {
    const down = fakeSource('lrclib', 'failed').source;
    const empty = fakeSource('netease', []).source;
    expect(
      await searchOnline(query, [down, fakeSource('kugou', 'failed').source], {
        mode: 'parallel',
        minimum: 'high',
      }),
    ).toBe('failed');
    expect(await searchOnline(query, [down, empty], { mode: 'parallel', minimum: 'high' })).toBe(
      'incomplete',
    );
    expect(await searchOnline(query, [empty], { mode: 'parallel', minimum: 'high' })).toBe(
      'missing',
    );
  });

  it('翻唱过不了门槛，答没有', async () => {
    const covers = fakeSource(
      'netease',
      [candidate('netease', 'cover', { artists: ['某翻唱'], album: '' })],
      { cover: WORD },
    );
    expect(await searchOnline(query, [covers.source], { mode: 'parallel', minimum: 'high' })).toBe(
      'missing',
    );
  });

  it('备选来源只在前面一份都没取到时才问，取到了也不与前面的比', async () => {
    const netease = fakeSource('netease', [candidate('netease', 'n')], { n: LINE });
    const lrcmux = fakeSource('lrcmux', [candidate('lrcmux', 'm', { content: WORD })]);
    const result = await searchOnline(query, [netease.source], {
      mode: 'parallel',
      minimum: 'high',
      fallbacks: [lrcmux.source],
    });
    expect(result).toMatchObject({ source: 'netease', content: LINE });
    expect(lrcmux.calls.search).toBe(0);

    const empty = fakeSource('netease', []);
    const backup = await searchOnline(query, [empty.source], {
      mode: 'sequential',
      minimum: 'high',
      fallbacks: [lrcmux.source],
    });
    expect(backup).toMatchObject({ source: 'lrcmux', content: WORD });
  });

  it('备选也没取到时，前后都失败才答失败', async () => {
    const down = () => fakeSource('lrclib', 'failed').source;
    const options = { mode: 'parallel', minimum: 'high' } as const;
    expect(
      await searchOnline(query, [down()], {
        ...options,
        fallbacks: [fakeSource('lrcmux', 'failed').source],
      }),
    ).toBe('failed');
    expect(
      await searchOnline(query, [down()], {
        ...options,
        fallbacks: [fakeSource('lrcmux', []).source],
      }),
    ).toBe('incomplete');
  });

  it('中止后不再问后面的来源，答 null', async () => {
    const controller = new AbortController();
    const first: LyricsSource = {
      id: 'lrclib',
      async search() {
        controller.abort();
        return [];
      },
      async fetch() {
        return 'missing';
      },
    };
    const second = fakeSource('netease', []);
    const result = await searchOnline(query, [first, second.source], {
      mode: 'sequential',
      minimum: 'high',
      signal: controller.signal,
    });
    expect(result).toBeNull();
    expect(second.calls.search).toBe(0);
  });
});
