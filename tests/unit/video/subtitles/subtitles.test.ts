import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import { subtitleName } from '../../../../src/video/subtitles/SubtitleMenu.tsx';
import {
  startSubtitles,
  type SubtitlesDeps,
  type SubtitlesService,
} from '../../../../src/video/subtitles/subtitles.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const DIR = 'E:\\Videos';
const MOVIE = `${DIR}\\Movie.mkv`;
const at = (name: string) => `${DIR}\\${name}`;
const srt = (text: string) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`;

/**
 * `files` 是视频目录里的文件名与内容，目录外的文件用完整路径作键。C 盘的路径读取被拒绝，不在表里的答
 * NOT_FOUND
 */
function setup(files: Record<string, string>, options: { readonly denied?: boolean } = {}) {
  const host = installFakeHost();
  const names = Object.keys(files).filter((name) => !name.includes('\\'));
  host.answer('file.list', () =>
    options.denied
      ? hostFailure('PERMISSION_DENIED')
      : { success: true, files: names, directories: [], items: names },
  );
  host.answer('file.read', (params) => {
    const path = String(params['path']);
    if (path.startsWith('C:\\')) return hostFailure('PERMISSION_DENIED');
    const text = files[path] ?? files[path.replace(`${DIR}\\`, '')];
    if (text === undefined) return hostFailure('NOT_FOUND');
    return { success: true, content: Buffer.from(text).toString('base64'), size: text.length };
  });
  const store = createStore();
  const video = atom<string | null>(MOVIE);
  const saved = new Map<string, string>();
  const storage: PrefStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  };
  /** 同一份 store 与存档上再起一个服务，等于下次播放 */
  const start = (
    deps: Partial<
      Pick<SubtitlesDeps, 'locale' | 'localeReady' | 'provided' | 'needLogin' | 'embedded'>
    > = {},
  ) => {
    const service = startSubtitles(store, {
      video,
      locale: atom('zh-CN'),
      host: host.fb,
      storage,
      ...deps,
    });
    onTestFinished(() => service.dispose());
    return service;
  };
  const state = (service: SubtitlesService) => store.get(service.state);
  const pick = (paths: string[]) =>
    host.answer('dialog.openFile', { success: true, canceled: false, filePaths: paths });
  return { host, store, video, start, state, pick };
}

describe('同名字幕', () => {
  it('同目录、同主名的字幕都列出，按界面语言自动选一条并显示', async () => {
    const { host, start, state } = setup({
      'Movie.mkv': '',
      'Movie.en.srt': srt('Hello'),
      'Movie.chs.srt': srt('你好'),
      'Other.srt': srt('别的'),
      'Movie.nfo': '',
    });
    const service = start();
    await vi.waitFor(() => expect(state(service).selected).toBe(at('Movie.chs.srt')));
    expect(host.callsTo('file.list')).toEqual([{ path: DIR }]);
    expect(state(service).sources.map((item) => [item.name, item.language])).toEqual([
      ['Movie.chs.srt', 'zh-Hans'],
      ['Movie.en.srt', 'en'],
    ]);
    expect(state(service).cues).toEqual([{ start: 1, end: 2, text: '你好' }]);
  });

  it('界面语言确定之前不自动选，确定后按最终的语言选', async () => {
    const { host, store, start, state } = setup({
      'Movie.mkv': '',
      'Movie.en.srt': srt('Hello'),
      'Movie.chs.srt': srt('你好'),
    });
    // 重新加载界面时画面先于语言就绪：首帧语言取浏览器的 en，宿主的中文晚到
    const locale = atom('en');
    let settled = () => {};
    const service = start({
      locale,
      localeReady: new Promise<void>((resolve) => (settled = resolve)),
    });
    // 替身宿主在微任务里应答，过一轮宏任务后目录已列出
    await vi.waitFor(() => expect(host.callsTo('file.list')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    store.set(locale, 'zh-CN');
    settled();
    await vi.waitFor(() => expect(state(service).selected).toBe(at('Movie.chs.srt')));
    expect(state(service).cues).toEqual([{ start: 1, end: 2, text: '你好' }]);
  });

  it('宿主拒绝读取视频所在目录：标出拒绝，列表为空', async () => {
    const { start, state } = setup({}, { denied: true });
    const service = start();
    await vi.waitFor(() => expect(state(service).denied).toBe(true));
    expect(state(service).sources).toEqual([]);
    expect(state(service).selected).toBeNull();
  });

  it('换视频时清空字幕与偏移，前一个视频晚到的读取丢掉', async () => {
    const { host, store, video, start, state } = setup({
      'Movie.srt': srt('一'),
      'Next.srt': srt('二'),
    });
    const reading = host.hold('file.read');
    const service = start();
    await vi.waitFor(() => expect(reading.pending).toHaveLength(1));
    service.nudge(0.5);
    store.set(video, at('Next.mkv'));
    await vi.waitFor(() => expect(reading.pending).toHaveLength(2));
    expect(state(service).offset).toBe(0);
    reading.release();
    await vi.waitFor(() => expect(state(service).selected).toBe(at('Next.srt')));
    expect(state(service).cues[0]?.text).toBe('二');
  });
});

describe('选择、开关与偏移', () => {
  it('选择与关闭都记在这个视频上，下次播放照用', async () => {
    const files = { 'Movie.en.srt': srt('Hello'), 'Movie.chs.srt': srt('你好') };
    const { start, state } = setup(files);
    const first = start();
    await vi.waitFor(() => expect(state(first).selected).toBe(at('Movie.chs.srt')));
    await first.select(at('Movie.en.srt'));
    first.dispose();

    const second = start();
    await vi.waitFor(() => expect(state(second).selected).toBe(at('Movie.en.srt')));
    await second.select(null);
    second.dispose();

    const third = start();
    await vi.waitFor(() => expect(state(third).sources).toHaveLength(2));
    expect(state(third).selected).toBeNull();
  });

  it('关了再开，回到关之前那一条，不重新自动选；答切换后正在显示的那一条', async () => {
    const { start, state } = setup({ 'Movie.en.srt': srt('Hello'), 'Movie.chs.srt': srt('你好') });
    const service = start();
    await vi.waitFor(() => expect(state(service).selected).not.toBeNull());
    await service.select(at('Movie.en.srt'));
    expect(await service.toggle()).toBeNull();
    expect(state(service).selected).toBeNull();
    expect(state(service).cues).toEqual([]);
    expect(await service.toggle()).toMatchObject({ path: at('Movie.en.srt'), language: 'en' });
    expect(state(service).selected).toBe(at('Movie.en.srt'));
  });

  it('偏移按 0.1 秒取整，可以复位', async () => {
    const { start, state } = setup({});
    const service = start();
    for (let step = 0; step < 3; step += 1) service.nudge(0.1);
    expect(state(service).offset).toBe(0.3);
    service.nudge(-0.5);
    expect(state(service).offset).toBe(-0.2);
    service.resetOffset();
    expect(state(service).offset).toBe(0);
  });
});

describe('手动加载', () => {
  it('选中的文件加进列表并显示，对话框从视频所在目录打开；下次播放重新读它', async () => {
    const outside = 'F:\\Subs\\Other.ja.srt';
    const { host, start, state, pick } = setup({ [outside]: srt('こんにちは') });
    pick([outside]);
    const first = start();
    await vi.waitFor(() => expect(host.callsTo('file.list')).toHaveLength(1));
    await first.load('加载字幕文件', '字幕文件');
    expect(host.callsTo('dialog.openFile')).toEqual([
      {
        title: '加载字幕文件',
        defaultPath: DIR,
        filters: [{ name: '字幕文件', extensions: ['srt', 'vtt', 'ass', 'ssa'] }],
      },
    ]);
    expect(state(first).sources.map((item) => [item.path, item.language])).toEqual([
      [outside, 'ja'],
    ]);
    expect(state(first).selected).toBe(outside);
    first.dispose();

    const second = start();
    await vi.waitFor(() => expect(state(second).selected).toBe(outside));
  });

  it('读取被拒绝、读不出字幕时给出原因，列表与正在显示的不变', async () => {
    const { start, state, pick } = setup({
      'Movie.srt': srt('一'),
      'E:\\Other\\bad.srt': 'not a subtitle',
    });
    const service = start();
    await vi.waitFor(() => expect(state(service).selected).toBe(at('Movie.srt')));
    pick(['C:\\Users\\me\\Videos\\Movie.srt']);
    await service.load('t', 'f');
    expect(state(service).notice).toBe('denied');
    pick(['E:\\Other\\bad.srt']);
    await service.load('t', 'f');
    expect(state(service).notice).toBe('empty');
    expect(state(service).sources).toHaveLength(1);
    expect(state(service).selected).toBe(at('Movie.srt'));
  });
});

describe('在线视频的字幕', () => {
  const KEY = 'bl:BV1PPYk6jEQr_41871804935';
  const cue = (text: string) => [{ start: 1, end: 2, text }];
  const PROVIDED = [
    { language: 'zh', name: '中文（自动生成）', generated: true, cues: cue('机器') },
    { language: 'en', name: 'English', generated: false, cues: cue('Hello') },
  ];

  it('列出随详情带来的字幕，不读目录；自动选择不选机器生成的；选择按视频的键记住，下次播放照用', async () => {
    const { host, video, store, start, state } = setup({});
    store.set(video, KEY);
    const provided = atom(PROVIDED);
    const first = start({ provided });
    await vi.waitFor(() => expect(state(first).cues).toEqual(cue('Hello')));
    expect(host.callsTo('file.list')).toEqual([]);
    expect(state(first).sources.map((item) => [item.name, item.language])).toEqual([
      ['中文（自动生成）', 'zh'],
      ['English', 'en'],
    ]);
    const machine = state(first).sources[0]?.path ?? '';
    await first.select(machine);
    expect(state(first).cues).toEqual(cue('机器'));
    first.dispose();

    const second = start({ provided });
    await vi.waitFor(() => expect(state(second).selected).toBe(machine));
    expect(host.callsTo('file.read')).toEqual([]);
  });

  it('只有机器生成的字幕时不自动打开；手动加载的对话框不指定起始目录', async () => {
    const { host, video, store, start, state, pick } = setup({ 'E:\\Subs\\a.srt': srt('外挂') });
    store.set(video, KEY);
    const service = start({ provided: atom(PROVIDED.slice(0, 1)) });
    await vi.waitFor(() => expect(state(service).sources).toHaveLength(1));
    expect(state(service).selected).toBeNull();
    pick(['E:\\Subs\\a.srt']);
    await service.load('t', 'f');
    expect(state(service).cues).toEqual([{ start: 1, end: 2, text: '外挂' }]);
    expect(host.callsTo('dialog.openFile')[0]).not.toHaveProperty('defaultPath');
  });

  it('画面先就绪、详情后到时，视频的键不变也补上字幕并自动选择', async () => {
    const { video, store, start, state } = setup({});
    store.set(video, KEY);
    const provided = atom<typeof PROVIDED>([]);
    const service = start({ provided });
    store.set(provided, PROVIDED);
    await vi.waitFor(() => expect(state(service).cues).toEqual(cue('Hello')));
    expect(state(service).sources).toHaveLength(2);
  });

  it('来源答复字幕要登录、又没有字幕时标出；详情里有字幕时不标', async () => {
    const { video, store, start, state } = setup({});
    store.set(video, KEY);
    const provided = atom<typeof PROVIDED>([]);
    const needLogin = atom(true);
    const service = start({ provided, needLogin });
    await vi.waitFor(() => expect(state(service).loginRequired).toBe(true));
    store.set(provided, PROVIDED);
    await vi.waitFor(() => expect(state(service).sources).toHaveLength(2));
    expect(state(service).loginRequired).toBe(false);
  });
});

describe('内嵌字幕', () => {
  const ASS = [
    '[Script Info]',
    '[Events]',
    'Format: Layer, Start, End, Style, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,{\\b1}你好',
  ].join('\n');
  const TRACKS = [
    { id: '1', type: 'subtitle' as const, codec: 'S_HDMV/PGS', language: 'chi' },
    { id: '3', type: 'subtitle' as const, codec: 'S_TEXT/UTF8', language: 'eng', name: 'Full' },
    { id: '4', type: 'subtitle' as const, codec: 'S_TEXT/ASS', language: 'chi', name: '简体中文' },
    { id: '5', type: 'subtitle' as const, codec: 'tx3g', language: 'und' },
  ];
  const trackKey = (id: string) => `${MOVIE}|track:${id}`;

  /** 轨道 id 到字幕文本；不在表里的答 `missing` 给的失败码 */
  function answerTracks(
    host: ReturnType<typeof setup>['host'],
    texts: Record<string, { readonly format: 'srt' | 'ass' | 'vtt'; readonly text: string }>,
    missing = 'NOT_SUPPORTED',
  ) {
    host.answer('media.readSubtitleTrack', (params) => {
      const answer = texts[String(params['trackId'])];
      return answer ? { success: true, ...answer } : hostFailure(missing);
    });
  }

  it('能读的轨接在同名字幕之后，读不了的另列；自动选择按界面语言，向宿主按轨道 id 读', async () => {
    const { host, start, state } = setup({ 'Movie.en.srt': srt('Hello') });
    answerTracks(host, { '4': { format: 'ass', text: ASS } });
    const service = start({ embedded: atom(TRACKS) });
    await vi.waitFor(() => expect(state(service).selected).toBe(trackKey('4')));
    expect(host.callsTo('media.readSubtitleTrack')).toEqual([{ path: MOVIE, trackId: '4' }]);
    expect(state(service).cues).toEqual([{ start: 1, end: 2, text: '你好' }]);
    expect(
      state(service).sources.map((item) => [item.origin, item.format, item.language, item.name]),
    ).toEqual([
      ['file', 'srt', 'en', 'Movie.en.srt'],
      ['embedded', 'srt', 'eng', 'Full'],
      ['embedded', 'ass', 'chi', '简体中文'],
      ['embedded', 'srt', null, ''],
    ]);
    expect(state(service).unavailable).toEqual([
      { name: '', language: 'chi', track: { id: '1', number: 1, codec: 'S_HDMV/PGS' } },
    ]);
  });

  it('选择记在这个视频上，下次播放照用；读过的轨不再问宿主', async () => {
    const { host, start, state } = setup({});
    answerTracks(host, {
      '3': { format: 'srt', text: srt('Hello') },
      '4': { format: 'ass', text: ASS },
    });
    const first = start({ embedded: atom(TRACKS) });
    await vi.waitFor(() => expect(state(first).selected).toBe(trackKey('4')));
    await first.select(trackKey('3'));
    expect(state(first).cues).toEqual([{ start: 1, end: 2, text: 'Hello' }]);
    await first.select(trackKey('4'));
    expect(host.callsTo('media.readSubtitleTrack')).toHaveLength(2);
    await first.select(trackKey('3'));
    first.dispose();

    const second = start({ embedded: atom(TRACKS) });
    await vi.waitFor(() => expect(state(second).selected).toBe(trackKey('3')));
  });

  it('菜单里的名字：语言名后带轨道名，以便区分同一语言的几条；都没有时写「字幕轨 n」', async () => {
    const { host, start, state } = setup({});
    answerTracks(host, {});
    const service = start({ embedded: atom(TRACKS) });
    await vi.waitFor(() => expect(state(service).sources).toHaveLength(3));
    const t = createTranslate(zhCN, {});
    const { sources, unavailable } = state(service);
    expect([...sources, ...unavailable].map((item) => subtitleName(item, 'zh-CN', t))).toEqual([
      '英语（Full）',
      '中文（简体中文）',
      '字幕轨 4',
      '中文',
    ]);
  });

  it('宿主不支持、读取失败、解析不出时给出各自的原因，正在显示的不变', async () => {
    const { host, start, state } = setup({});
    answerTracks(host, {
      '4': { format: 'ass', text: ASS },
      '5': { format: 'srt', text: 'not a subtitle' },
    });
    const service = start({ embedded: atom(TRACKS) });
    await vi.waitFor(() => expect(state(service).selected).toBe(trackKey('4')));
    await service.select(trackKey('3'));
    expect(state(service).notice).toBe('trackUnsupported');
    await service.select(trackKey('5'));
    expect(state(service).notice).toBe('trackEmpty');
    answerTracks(host, {}, 'OPERATION_FAILED');
    await service.select(trackKey('3'));
    expect(state(service).notice).toBe('trackFailed');
    expect(state(service).selected).toBe(trackKey('4'));
  });
});
