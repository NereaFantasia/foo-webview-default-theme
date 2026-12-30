import { createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  launchOnline,
  onlineOpeningAtom,
  onlineRefusedAtom,
  supersedeLaunch,
} from '../../../src/playback/onlineLaunch.ts';
import { CHECK_FAILURE_HEADER } from '../../../src/server/onlineAddress.ts';

const online = (id: string, platform = 'am') =>
  `http://127.0.0.1:51234/music/stream/${platform}/${id}.m4a?q=320k`;
const refused = (code: string) =>
  new Response(null, { status: 502, headers: { [CHECK_FAILURE_HEADER]: code } });

const request = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal('fetch', request));
afterEach(() => {
  vi.unstubAllGlobals();
  request.mockReset();
});

function setup() {
  const store = createStore();
  const run = vi.fn(async () => true);
  return { store, run, notice: () => store.get(onlineRefusedAtom) };
}

describe('点播在线曲目前先核对能否打开', () => {
  it('打不开时不起播，记下曲目与原因，不算起播失败；下一次点播清掉原因', async () => {
    const { store, run, notice } = setup();
    request.mockResolvedValueOnce(refused('unplayable'));
    expect(await launchOnline(store, [online('1')], 0, run)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(notice()).toEqual({ ref: { platform: 'am', id: '1' }, code: 'unplayable' });
    request.mockResolvedValueOnce(new Response(null));
    expect(await launchOnline(store, [online('2')], 0, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });

  it('核对通过后，起播本身的失败照原样答回', async () => {
    const { store } = setup();
    request.mockResolvedValue(new Response(null));
    expect(await launchOnline(store, [online('1')], 0, async () => false)).toBe(false);
  });

  it.each([
    ['本地文件', 'file://E:\\Music\\a.flac'],
    ['网络电台', 'http://radio.example/live'],
    ['没有路径', undefined],
  ])('%s不核对', async (_name, path) => {
    const { store, run } = setup();
    expect(await launchOnline(store, path === undefined ? [] : [path], 0, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it('播放整张时，要会员、没有音源的曲目依次跳过，从第一首能打开的起播，并提示跳过的原因', async () => {
    const { store, run, notice } = setup();
    request
      .mockResolvedValueOnce(refused('membership-required'))
      .mockResolvedValueOnce(refused('unplayable'))
      .mockResolvedValueOnce(new Response(null));
    await launchOnline(
      store,
      ['1', '2', '3', '4'].map((id) => online(id)),
      0,
      run,
    );
    expect(run).toHaveBeenCalledExactlyOnceWith(2);
    expect(notice()?.ref.id).toBe('2');
  });

  it.each(['audio-too-large', 'no-compatible-audio'])(
    '播放整张时遇到 %s，从下一首可播放的曲目起播',
    async (code) => {
      const { store, run, notice } = setup();
      request.mockResolvedValueOnce(refused(code)).mockResolvedValueOnce(new Response(null));
      await launchOnline(store, [online('1'), online('2')], 0, run);
      expect(run).toHaveBeenCalledWith(1);
      expect(notice()).toEqual({ ref: { platform: 'am', id: '1' }, code });
    },
  );

  it('整张都放不了时只核对前几首', async () => {
    const { store, run, notice } = setup();
    request.mockImplementation(async () => refused('unplayable'));
    const list = Array.from({ length: 40 }, (_, at) => online(String(at)));
    expect(await launchOnline(store, list, 0, run)).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(5);
    expect(notice()?.code).toBe('unplayable');
  });

  it.each([
    ['点的是列表中间的一首', 1, 'unplayable'],
    ['登录已失效', 0, 'authentication'],
  ])('%s时不换下一首', async (_name, index, code) => {
    const { store, run, notice } = setup();
    request.mockImplementation(async () => refused(code));
    await launchOnline(
      store,
      ['1', '2', '3'].map((id) => online(id)),
      index,
      run,
    );
    expect(run).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(notice()).toEqual({ ref: { platform: 'am', id: String(index + 1) }, code });
  });

  it('连点同一首只核对一次，两次点播得到同一个结果', async () => {
    const { store, run } = setup();
    let answer: (response: Response) => void = () => {};
    request.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const first = launchOnline(store, [online('1')], 0, run);
    const second = launchOnline(store, [online('1')], 0, run);
    answer(new Response(null));
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('换点另一首时，先前的核对立即取消并结束等待', async () => {
    const { store, run } = setup();
    request.mockImplementationOnce(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const first = launchOnline(store, [online('1')], 0, run);
    request.mockResolvedValueOnce(new Response(null));
    await launchOnline(store, [online('2')], 0, run);
    expect(await first).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('很快打开的不出加载状态；打开得慢时给出这一首，宿主迟迟不换曲也会收起', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const { store, run } = setup();
    const slow = (ms: number) =>
      request.mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(new Response(null)), ms)),
      );
    const opening = () => store.get(onlineOpeningAtom);
    slow(200);
    const quick = launchOnline(store, [online('1')], 0, run);
    await vi.advanceTimersByTimeAsync(1000);
    expect(opening()).toBeNull();
    await quick;
    slow(2000);
    const waited = launchOnline(store, [online('2')], 0, run);
    await vi.advanceTimersByTimeAsync(1000);
    expect(opening()).toBe('am:2');
    await vi.advanceTimersByTimeAsync(1200);
    expect(run).toHaveBeenCalledTimes(2);
    expect(opening()).toBe('am:2');
    await vi.advanceTimersByTimeAsync(2000);
    expect(opening()).toBeNull();
    expect(await waited).toBe(true);
  });

  it('联系不上后端时照常起播', async () => {
    const { store, run, notice } = setup();
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await launchOnline(store, [online('1')], 0, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });

  it.each(['点播另一首', '从别处起播'])('核对期间%s，先前的一首不再起播也不提示', async (how) => {
    const { store, run, notice } = setup();
    let answer: (response: Response) => void = () => {};
    request.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const first = launchOnline(store, [online('1')], 0, run);
    const second = vi.fn(async () => true);
    if (how === '点播另一首') await launchOnline(store, ['file://E:\\Music\\a.flac'], 0, second);
    else supersedeLaunch(store);
    answer(refused('unplayable'));
    expect(await first).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
  });
});
