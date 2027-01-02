import { startLyricsArchive } from '../../../src/lyrics/lyricsArchive.ts';
import type { LyricsCacheService } from '../../../src/lyrics/lyricsCache.ts';
import { lyricsCandidateId } from '../../../src/lyrics/lyricsSearchSession.ts';
import type { FoundLyrics } from '../../../src/lyrics/online/lyricsSearch.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startLocalLyrics } from '../../../src/lyrics/lyricsLocal.ts';
import type { LyricsPrefs } from '../../../src/lyrics/lyricsPrefs.ts';
import { startLyrics, type LyricsTarget } from '../../../src/lyrics/lyricsService.ts';
import type { HostResponse } from '../../fixtures/fakeHost.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { flush } from '../../fixtures/playingTrack.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const target = (key = 'a', title = key, local = true): LyricsTarget => ({
  key,
  handle: `E:/Music/${key}.flac|subsong:1`,
  local,
  query: { title, artists: ['艺人'], album: '专辑', albumArtists: [], durationMs: 120_000 },
});

const httpLyrics = (
  title: string,
  lyrics = `[00:01]${title}歌词`,
): Extract<HostResponse<'http.get'>, { success: true }> => ({
  success: true,
  status: 200,
  headers: {},
  responseType: 'text',
  body: JSON.stringify([
    {
      id: 1,
      trackName: title,
      artistName: '艺人',
      albumName: '专辑',
      duration: 120,
      syncedLyrics: lyrics,
    },
  ]),
});

function setup(
  enabled = false,
  withArchive = false,
  cache?: Pick<LyricsCacheService, 'lookup' | 'store'>,
) {
  const host = installFakeHost();
  host.answer('lyrics.get', { success: true, available: false, path: '' });
  host.answer('http.get', (params) => {
    const url = new URL(String(params['url']));
    return httpLyrics(url.searchParams.get('q') ?? url.searchParams.get('track_name') ?? '');
  });
  const store = createStore();
  const current = atom<LyricsTarget | null>(null);
  const active = atom(true);
  const connected = atom(true);
  const pref = atom<LyricsPrefs>({ enabled, sources: ['lrclib'] });
  const display = atom({ hideCredits: true });
  const local = startLocalLyrics(store, { host: host.fb, track: current, connected });
  const archive = withArchive
    ? startLyricsArchive(store, current, host.fb, createMemoryConfigWriter(host.fb))
    : undefined;
  const service = startLyrics(store, {
    host: host.fb,
    track: current,
    active,
    connected,
    local,
    prefs: { pref },
    archive,
    cache,
    display,
  });
  onTestFinished(() => {
    service.dispose();
    local.dispose();
    archive?.dispose();
  });
  return {
    host,
    store,
    service,
    local,
    state: () => store.get(service.state),
    play: (next: LyricsTarget | null) => store.set(current, next),
    show: (value: boolean) => store.set(active, value),
    connect: (value: boolean) => store.set(connected, value),
    order: (order: NonNullable<LyricsPrefs['order']>) =>
      store.set(pref, { ...store.get(pref), order }),
    hideCredits: (value: boolean) => store.set(display, { hideCredits: value }),
    online: (value: boolean) => store.set(pref, { ...store.get(pref), enabled: value }),
    ask: (sources: LyricsPrefs['sources']) => store.set(pref, { ...store.get(pref), sources }),
  };
}

describe('当前曲目歌词', () => {
  it('手动选词优先于本地，重读恢复自动选择；换曲不沿用手选词', async () => {
    const env = setup(true);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      source: 'embedded',
      path: '',
      lyrics: '本地词',
      synced: false,
    });
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready', source: 'embedded' });
    await env.service.search('手动曲名');
    const candidate = env.store.get(env.service.choices).candidates[0];
    if (!candidate) throw new Error('缺少候选');
    expect(await env.service.choose(candidate)).toBe(true);
    expect(env.state()).toMatchObject({
      status: 'ready',
      source: 'lrclib',
      candidate: { title: '手动曲名' },
    });
    env.show(false);
    env.show(true);
    expect(env.state()).toMatchObject({ source: 'lrclib' });
    env.service.refresh();
    await expect.poll(env.state).toMatchObject({ source: 'embedded' });
    env.play(target('b'));
    await expect.poll(env.state).toMatchObject({ key: 'b', source: 'embedded' });
  });

  it('换曲与取消丢弃候选；不接受旧候选对新曲目的应用', async () => {
    const env = setup(true);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready' });
    await env.service.search('候选');
    const candidate = env.store.get(env.service.choices).candidates[0];
    if (!candidate) throw new Error('缺少候选');
    env.play(target('b'));
    expect(await env.service.choose(candidate)).toBe(false);
    await expect.poll(env.state).toMatchObject({ key: 'b', status: 'ready' });
    const held = env.host.hold('http.get');
    const waiting = env.service.search('旧查询');
    await expect.poll(() => held.pending.length).toBe(1);
    env.service.cancelSearch();
    held.respond(0, httpLyrics('旧查询'));
    await waiting;
    expect(env.store.get(env.service.choices)).toMatchObject({ status: 'idle', candidates: [] });
  });

  it('未开启联网时手动搜索不发送请求；取消期间不覆盖原歌词', async () => {
    const env = setup();
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'missing' });
    await env.service.search('歌');
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    expect(env.state()).toMatchObject({ status: 'missing' });
  });

  it.each(['hide', 'disable', 'disconnect', 'stop', 'dispose'])(
    '手动搜索在 %s 后丢弃旧候选',
    async (action) => {
      const env = setup(true);
      env.play(target());
      await expect.poll(env.state).toMatchObject({ status: 'ready' });
      const held = env.host.hold('http.get');
      const waiting = env.service.search('关键词');
      await expect.poll(() => held.pending.length).toBe(1);
      if (action === 'hide') env.show(false);
      if (action === 'disable') env.online(false);
      if (action === 'disconnect') env.connect(false);
      if (action === 'stop') env.play(null);
      if (action === 'dispose') env.service.dispose();
      held.respond(0, httpLyrics('过期候选'));
      await waiting;
      expect(env.store.get(env.service.choices)).toMatchObject({ status: 'idle', candidates: [] });
    },
  );

  it('全局顺序可以让在线优先，也会回退到本地', async () => {
    const env = setup(true);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      source: 'embedded',
      path: '',
      lyrics: '本地歌词',
      synced: false,
    });
    env.order(['line', 'local', 'word', 'plain']);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ source: 'lrclib' });
    env.order(['word', 'local', 'line', 'plain']);
    await expect.poll(env.state).toMatchObject({ source: 'embedded' });
    env.online(false);
    env.order(['line', 'plain', 'local', 'word']);
    expect(env.state()).toMatchObject({ source: 'embedded' });
  });

  it('默认版本在重新读取后保留，恢复自动选择才清除；跳转夹在曲长内', async () => {
    const env = setup(true, true);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      source: 'embedded',
      path: '',
      lyrics: '本地歌词',
      synced: false,
    });
    env.play(target());
    await expect.poll(env.state).toMatchObject({ source: 'embedded' });
    await env.service.search('默认版本');
    const candidate = env.store.get(env.service.choices).candidates[0];
    if (!candidate) throw new Error('缺少候选');
    expect(await env.service.choose(candidate, true)).toBe(true);
    await expect
      .poll(() => env.host.config.get('defaultTheme.lyrics.track.a'))
      .toHaveProperty('selected');
    env.service.refresh();
    expect(env.state()).toMatchObject({ source: 'lrclib' });
    await env.service.setOffset(2);
    expect(env.store.get(env.service.offset)).toBe(2);
    env.service.refresh();
    expect(env.store.get(env.service.offset)).toBe(2);
    expect(env.service.seekTime(10)).toBe(12);
    expect(env.service.seekTime(119)).toBe(120);
    await env.service.setOffset(-3);
    expect(env.service.seekTime(1)).toBe(0);
    await env.service.restoreAutomatic();
    await expect.poll(env.state).toMatchObject({ source: 'embedded' });
  });

  it('恢复自动选择即时取词，保存稍后完成不作废已经发出的取词', async () => {
    const env = setup(true, true);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ source: 'lrclib' });
    await env.service.search('默认版本');
    const candidate = env.store.get(env.service.choices).candidates[0];
    if (!candidate) throw new Error('缺少候选');
    await env.service.choose(candidate, true);
    await expect
      .poll(() => env.host.config.get('defaultTheme.lyrics.track.a'))
      .toHaveProperty('selected');
    const saving = env.host.hold('config.set');
    const fetching = env.host.hold('http.get');
    const restored = env.service.restoreAutomatic();
    await expect.poll(() => fetching.pending.length).toBe(1);
    saving.respond(0, { success: true, key: 'defaultTheme.lyrics.track.a' });
    await restored;
    fetching.respond(0, httpLyrics('a', '[00:01]恢复后的自动歌词'));
    await expect.poll(env.state).toMatchObject({
      source: 'lrclib',
      content: { kind: 'synced', lines: [{ words: [{ word: '恢复后的自动歌词' }] }] },
    });
    expect(fetching.pending).toHaveLength(0);
  });

  it('同一关键词失败后可重新搜索，显式刷新跳过成功缓存', async () => {
    const env = setup(true);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ source: 'lrclib' });
    env.host.answer('http.get', hostFailure('OPERATION_FAILED'));
    await env.service.search('重试关键词');
    expect(env.store.get(env.service.choices).failed).toEqual(['lrclib']);
    env.host.answer('http.get', httpLyrics('恢复结果'));
    await env.service.search('重试关键词');
    expect(env.store.get(env.service.choices)).toMatchObject({
      candidates: [{ title: '恢复结果' }],
      failed: [],
    });
    env.host.answer('http.get', httpLyrics('更新结果'));
    await env.service.search('重试关键词', true);
    expect(env.store.get(env.service.choices)).toMatchObject({
      candidates: [{ title: '更新结果' }],
      failed: [],
    });
  });

  it('候选预览不替换正文，页面往返保留搜索与正文缓存', async () => {
    const env = setup(true);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready' });
    const before = env.state();
    await env.service.search('另一个版本');
    const candidate = env.store.get(env.service.choices).candidates[0];
    if (!candidate) throw new Error('缺少候选');
    expect(await env.service.previewCandidate(candidate)).not.toBeNull();
    expect(env.state()).toEqual(before);
    env.show(false);
    env.show(true);
    expect(env.store.get(env.service.choices)).toMatchObject({
      status: 'ready',
      keywords: '另一个版本',
    });
    const calls = env.host.callsTo('http.get').length;
    await env.service.search('另一个版本');
    expect(env.store.get(env.service.choices).candidates).toEqual([candidate]);
    expect(env.host.callsTo('http.get')).toHaveLength(calls);
    expect(await env.service.choose({ ...candidate })).toBe(true);
    expect(env.state()).toMatchObject({ candidate: { title: '另一个版本' } });
  });

  it('本地优先，启用在线也不搜索已有歌词；纯文本保留原文', async () => {
    const env = setup(true);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      path: '',
      source: 'embedded',
      lyrics: '第一行\n第二行',
      synced: false,
    });
    env.play(target());
    await expect.poll(env.state).toMatchObject({
      status: 'ready',
      key: 'a',
      source: 'embedded',
      content: { kind: 'plain', lines: ['第一行', '第二行'] },
    });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
  });

  it('本地缺词时默认不联网，主动开启后显示在线来源及内容', async () => {
    const env = setup();
    env.play(target());
    await expect.poll(env.state).toStrictEqual({ status: 'missing', key: 'a', reason: 'local' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    env.online(true);
    await expect.poll(env.state).toMatchObject({ status: 'ready', key: 'a', source: 'lrclib' });
    const sent = env.host.callsTo('http.get');
    expect(JSON.stringify(sent)).not.toContain('E:/Music');
    expect(JSON.stringify(sent)).not.toContain('subsong');
  });

  it('纯音乐不到在线来源找词；本地文件里有词时照常显示', async () => {
    const env = setup(true);
    env.play({ ...target(), instrumental: true });
    await expect
      .poll(env.state)
      .toStrictEqual({ status: 'missing', key: 'a', reason: 'instrumental' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      source: 'embedded',
      path: '',
      lyrics: '本地词',
      synced: false,
    });
    env.play({ ...target('b'), instrumental: true });
    await expect.poll(env.state).toMatchObject({ status: 'ready', source: 'embedded' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
  });

  it('本地文件标签标为纯音乐时不联网找词', async () => {
    const env = setup(true);
    env.host.answer('titleformat.evalFields', { success: true, path: 'a', language: 'zxx' });
    env.play(target());
    await expect
      .poll(env.state)
      .toStrictEqual({ status: 'missing', key: 'a', reason: 'instrumental' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
  });

  it('不可见时等待；可见才搜索，显示过的结果在切换页签后保留', async () => {
    const env = setup(true);
    env.show(false);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'waiting' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    env.show(true);
    await expect.poll(env.state).toMatchObject({ status: 'ready', source: 'lrclib' });
    const result = env.state();
    env.show(false);
    env.show(true);
    expect(env.state()).toStrictEqual(result);
    expect(env.host.callsTo('http.get')).toHaveLength(1);
  });

  it('切歌立即撤掉旧结果，晚到应答不能覆盖新歌', async () => {
    const env = setup(true);
    const held = env.host.hold('http.get');
    env.play(target('a'));
    await expect.poll(() => env.host.callsTo('http.get').length).toBe(1);
    env.play(target('b'));
    expect(env.state()).toMatchObject({ status: 'loading', key: 'b' });
    await expect.poll(() => env.host.callsTo('http.get').length).toBe(2);
    held.respond(1, httpLyrics('b'));
    await expect.poll(env.state).toMatchObject({ status: 'ready', key: 'b' });
    const result = env.state();
    held.respond(0, httpLyrics('a'));
    await flush();
    expect(env.state()).toStrictEqual(result);
  });

  it('网络流相同路径换曲名也会换词，不调用本地读取', async () => {
    const env = setup(true);
    env.play(target('radio', 'a', false));
    await expect.poll(env.state).toMatchObject({ status: 'ready', candidate: { title: 'a' } });
    env.play(target('radio', 'b', false));
    await expect.poll(env.state).toMatchObject({ status: 'ready', candidate: { title: 'b' } });
    expect(env.host.callsTo('lyrics.get')).toHaveLength(0);
  });

  it.each(['hide', 'disable', 'disconnect', 'stop', 'dispose'])(
    '%s 中止等待，不收旧结果或继续第二次搜索',
    async (action) => {
      const env = setup(true);
      const held = env.host.hold('http.get');
      env.play(target());
      await expect.poll(() => env.host.callsTo('http.get').length).toBe(1);
      if (action === 'hide') env.show(false);
      if (action === 'disable') env.online(false);
      if (action === 'disconnect') env.connect(false);
      if (action === 'stop') env.play(null);
      if (action === 'dispose') env.service.dispose();
      const stopped = env.state();
      held.respond(0, { ...httpLyrics('a'), body: '[]' });
      await flush();
      expect(env.state()).toStrictEqual(stopped);
      expect(env.host.callsTo('http.get')).toHaveLength(1);
      if (action === 'hide') {
        env.show(true);
        await expect.poll(() => env.host.callsTo('http.get').length).toBe(2);
        held.respond(0, httpLyrics('a'));
        await expect.poll(env.state).toMatchObject({ status: 'ready', key: 'a' });
      }
    },
  );

  it('在线已显示后关闭联网，撤掉在线内容', async () => {
    const env = setup(true);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready' });
    env.online(false);
    expect(env.state()).toStrictEqual({ status: 'missing', key: 'a', reason: 'local' });
  });

  it('读取失败与缺词分开；在线没有结果不能掩盖本地读取失败', async () => {
    const env = setup();
    env.host.answer('lyrics.get', hostFailure('OPERATION_FAILED'));
    env.host.answer('http.get', { ...httpLyrics('a'), body: '[]' });
    env.play(target());
    await expect.poll(env.state).toStrictEqual({ status: 'failed', key: 'a', stage: 'local' });
    env.online(true);
    await expect.poll(() => env.host.callsTo('http.get').length).toBe(2);
    await expect.poll(env.state).toStrictEqual({ status: 'failed', key: 'a', stage: 'local' });
  });

  it('请求失败记住结果，不因切换页签反复请求；主动重试重新读取本地', async () => {
    const env = setup(true);
    env.host.answer('http.get', hostFailure('OPERATION_FAILED'));
    env.play(target());
    await expect.poll(env.state).toStrictEqual({ status: 'failed', key: 'a', stage: 'online' });
    env.show(false);
    env.show(true);
    expect(env.host.callsTo('http.get')).toHaveLength(1);
    env.host.answer('lyrics.get', {
      success: true,
      available: true,
      path: '',
      source: 'file',
      lyrics: '刚保存的歌词',
      synced: false,
    });
    env.service.refresh();
    await expect.poll(env.state).toMatchObject({
      status: 'ready',
      source: 'file',
      content: { kind: 'plain', lines: ['刚保存的歌词'] },
    });
  });

  it('缺少曲名或艺人时不把路径拿去搜索', async () => {
    const env = setup(true);
    env.play(target('a', ''));
    await expect.poll(env.state).toStrictEqual({ status: 'missing', key: 'a', reason: 'metadata' });
    const next = target('b');
    env.play({ ...next, query: { ...next.query, artists: [] } });
    await expect.poll(env.state).toStrictEqual({ status: 'missing', key: 'b', reason: 'metadata' });
    env.host.answer('lyrics.get', hostFailure('OPERATION_FAILED'));
    env.service.refresh();
    await expect.poll(env.state).toStrictEqual({ status: 'failed', key: 'b', stage: 'local' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
  });

  it('重连后重新读本地；释放后的重试不会请求宿主', async () => {
    const env = setup();
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'missing' });
    env.connect(false);
    expect(env.state()).toStrictEqual({ status: 'idle' });
    env.connect(true);
    await expect.poll(env.state).toMatchObject({ status: 'missing' });
    expect(env.host.callsTo('lyrics.get')).toHaveLength(2);
    env.service.dispose();
    env.service.refresh();
    expect(env.host.callsTo('lyrics.get')).toHaveLength(2);
  });
});

const CACHED: FoundLyrics = {
  source: 'netease',
  content: { kind: 'plain', lines: ['缓存里的词'] },
  candidate: {
    source: 'netease',
    ref: 'cached',
    title: 'a',
    artists: ['艺人'],
    album: '专辑',
    durationMs: 120_000,
  },
  match: { level: 'high', points: 20 },
};

function fakeCache(first?: FoundLyrics | 'missing') {
  return {
    lookup: vi.fn<LyricsCacheService['lookup']>(() => Promise.resolve(first)),
    store: vi.fn<LyricsCacheService['store']>(),
  };
}

describe('自动取词的缓存', () => {
  it('命中时直接用缓存里的歌词，不联网也不再写回', async () => {
    const cache = fakeCache(CACHED);
    const env = setup(true, false, cache);
    env.play(target());
    await expect.poll(env.state).toMatchObject({
      status: 'ready',
      source: 'netease',
      candidate: { ref: 'cached' },
      content: { kind: 'plain' },
    });
    expect(cache.lookup).toHaveBeenCalledOnce();
    expect(cache.lookup.mock.calls[0]?.[0]).toMatchObject({ title: 'a', artists: ['艺人'] });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    expect(cache.store).not.toHaveBeenCalled();
  });

  it('缓存里记的是「没有」时按没有找到处理，同样不联网', async () => {
    const cache = fakeCache('missing');
    const env = setup(true, false, cache);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'missing', reason: 'online' });
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    expect(cache.store).not.toHaveBeenCalled();
  });

  it('没命中就联网，取到的歌词写回缓存；联网失败不写', async () => {
    const cache = fakeCache();
    const env = setup(true, false, cache);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready', source: 'lrclib' });
    expect(cache.store).toHaveBeenCalledOnce();
    expect(cache.store.mock.calls[0]?.[2]).toMatchObject({ source: 'lrclib' });
    const failing = fakeCache();
    const other = setup(true, false, failing);
    other.host.answer('http.get', hostFailure('OPERATION_FAILED'));
    other.play(target('b'));
    await expect.poll(other.state).toMatchObject({ status: 'failed', stage: 'online' });
    expect(failing.store).not.toHaveBeenCalled();
  });

  it('都明确没有时记下没有；有来源没问到时照样显示没有找到，但不记', async () => {
    const reply = (url: unknown) =>
      String(url).startsWith('https://lrclib.net')
        ? { ...httpLyrics('a'), body: '[]' }
        : hostFailure('OPERATION_FAILED');
    const cache = fakeCache();
    const env = setup(true, false, cache);
    env.host.answer('http.get', ({ url }) => reply(url));
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'missing', reason: 'online' });
    expect(cache.store.mock.calls.map(([, , result]) => result)).toEqual(['missing']);
    env.ask(['lrclib', 'kugou']);
    env.play(target('b'));
    await expect.poll(env.state).toMatchObject({ status: 'missing', key: 'b', reason: 'online' });
    expect(cache.store).toHaveBeenCalledOnce();
  });

  it('制作名单只在显示时隐藏：缓存留原文，开关切换不重新取词，预览与用上后一致', async () => {
    const cache = fakeCache();
    const env = setup(true, false, cache);
    env.host.answer('http.get', httpLyrics('a', '[00:00]词：某人\n[00:01]曲：某人\n[00:14]a歌词'));
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready' });
    const lines = () => {
      const state = env.state();
      return state.status === 'ready' ? state.content.lines.length : 0;
    };
    const hidden = env.state();
    expect(lines()).toBe(1);
    const stored = cache.store.mock.calls[0]?.[2];
    expect(typeof stored === 'object' && stored.content.lines).toHaveLength(3);
    if (hidden.status !== 'ready' || !hidden.candidate) throw new Error('缺少候选');
    await env.service.previewCandidate(hidden.candidate);
    expect(env.store.get(env.service.preview)).toMatchObject({ content: hidden.content });
    const asked = env.host.callsTo('http.get').length;
    env.hideCredits(false);
    expect(lines()).toBe(3);
    env.hideCredits(true);
    const again = env.state();
    expect(again.status === 'ready' && again.content).toBe(hidden.content);
    expect(env.host.callsTo('http.get')).toHaveLength(asked);
  });

  it('重新读取绕过缓存并覆盖写；只绕过这一次', async () => {
    const cache = fakeCache(CACHED);
    const env = setup(true, false, cache);
    env.play(target());
    await expect.poll(env.state).toMatchObject({ source: 'netease' });
    env.service.refresh();
    await expect.poll(env.state).toMatchObject({ status: 'ready', source: 'lrclib' });
    expect(cache.lookup).toHaveBeenCalledOnce();
    expect(cache.store).toHaveBeenCalledOnce();
    env.play(target('b'));
    await expect.poll(env.state).toMatchObject({ key: 'b', source: 'netease' });
    expect(cache.lookup).toHaveBeenCalledTimes(2);
  });

  it('自动取到的歌词登记进手动搜索的会话，预览它不再发请求', async () => {
    const env = setup(true, false, fakeCache());
    env.play(target());
    await expect.poll(env.state).toMatchObject({ status: 'ready', source: 'lrclib' });
    const ready = env.state();
    if (ready.status !== 'ready' || !ready.candidate) throw new Error('缺少候选');
    const id = lyricsCandidateId(ready.candidate);
    expect(env.service.candidate(id)).toBeDefined();
    const before = env.host.callsTo('http.get').length;
    expect(await env.service.previewCandidate(ready.candidate)).toEqual(ready.content);
    expect(env.host.callsTo('http.get')).toHaveLength(before);
  });
});
