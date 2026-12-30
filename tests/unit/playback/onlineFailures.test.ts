import { atom, createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { MusicClient } from '../../../src/playback/musicClient.ts';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { en } from '../../../src/i18n/en.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import {
  failureReason,
  failureReasonKey,
  onlineFailuresAtom,
  onlineLocalAtom,
  onlineSkipAtom,
  onlineUnblockedAtom,
  startOnlineFailures,
} from '../../../src/playback/onlineFailures.ts';
import {
  MUSIC_FAILURE_LIMIT,
  type MusicStreamFailures,
} from '../../../src/server/musicProtocol.ts';
import { playbackAtom, startPlayback } from '../../../src/playback/playback.ts';
import { noteSkip } from '../../../src/playback/skipIntent.ts';
import { onlineRefusedAtom } from '../../../src/playback/onlineLaunch.ts';
import { onlineAddress, SILENT_SECONDS } from '../../../src/server/onlineAddress.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

afterEach(() => {
  vi.useRealTimers();
});

const STARTING = { command: 'next', paused: false } as const;
const failure = (seq: number, id = String(seq)) =>
  ({ seq, ref: { platform: 'wy', id }, code: 'membership-required', at: seq }) as const;
const source = (seq: number, id: string, unblocked: boolean) =>
  ({ seq, ref: { platform: 'wy', id }, unblocked, at: seq }) as const;
const NONE: MusicStreamFailures = { latest: 0, items: [], sources: [] };

function setup(failures: MusicClient['failures']) {
  const host = installFakeHost();
  const store = createStore();
  const client = { failures: vi.fn(failures) };
  const playing = atom<string | null>(null);
  const service = startOnlineFailures(store, client, host.fb, playing);
  onTestFinished(() => service.dispose());
  return { host, store, client, service, playing, list: () => store.get(onlineFailuresAtom) };
}

describe('在线曲目的播放失败', () => {
  it('从页面载入的时刻问起，换曲或停止时才问，之后从答过的最新序号接着问', async () => {
    vi.useFakeTimers({ now: 1000, toFake: ['Date'] });
    const answers: MusicStreamFailures[] = [
      { latest: 1005, items: [failure(1004), failure(1005)], sources: [] },
      { latest: 1005, items: [], sources: [] },
    ];
    const { host, client, list } = setup(async () => answers.shift() ?? NONE);
    expect(client.failures).not.toHaveBeenCalled();
    host.emit('playback:starting', STARTING);
    await vi.waitFor(() => expect(list()).toHaveLength(2));
    host.emit('playback:trackChanged', makeTrack());
    await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(2));
    expect(client.failures.mock.calls.map(([after]) => after)).toEqual([1000, 1005]);
    expect(list().map((item) => item.seq)).toEqual([1004, 1005]);
  });

  it('问的时候又换了曲，答完再问一次；问不到时不丢起点', async () => {
    let answer: (value: MusicStreamFailures) => void = () => {};
    const { host, client, list } = setup(
      () => new Promise<MusicStreamFailures>((resolve) => (answer = resolve)),
    );
    host.emit('playback:starting', STARTING);
    host.emit('playback:trackChanged', makeTrack());
    host.emit('playback:stopped', { reason: 'eof' });
    expect(client.failures).toHaveBeenCalledTimes(1);
    const start = client.failures.mock.calls[0]?.[0] ?? 0;
    answer({ latest: start + 1, items: [failure(start + 1)], sources: [] });
    await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(2));
    expect(client.failures.mock.calls[1]?.[0]).toBe(start + 1);
    expect(list()).toHaveLength(1);

    client.failures.mockRejectedValueOnce(new Error('后端暂不可用'));
    answer({ latest: start + 1, items: [], sources: [] });
    host.emit('playback:starting', STARTING);
    await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(3));
    host.emit('playback:starting', STARTING);
    await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(4));
    expect(client.failures.mock.calls[3]?.[0]).toBe(start + 1);
  });

  it('保留最近一批失败，超出容量时丢掉最早的记录', async () => {
    const items = Array.from({ length: MUSIC_FAILURE_LIMIT + 10 }, (_, index) =>
      failure(5000 + index),
    );
    const { host, list } = setup(async () => ({
      latest: 5009 + MUSIC_FAILURE_LIMIT,
      items,
      sources: [],
    }));
    host.emit('playback:stopped', { reason: 'eof' });
    await vi.waitFor(() => expect(list()).toHaveLength(MUSIC_FAILURE_LIMIT));
    expect(list()[0]?.seq).toBe(5010);
  });

  it('问到之前几秒内的失败当成刚被跳过，留给提示；早就记下的不算，关掉后清空', async () => {
    vi.useFakeTimers({ now: 100_000, toFake: ['Date'] });
    const answers: MusicStreamFailures[] = [
      { latest: 100_001, items: [{ ...failure(100_001, '9'), at: 90_000 }], sources: [] },
      { latest: 100_002, items: [{ ...failure(100_002, '7'), at: 99_000 }], sources: [] },
    ];
    const { host, store, service } = setup(async () => answers.shift() ?? NONE);
    host.emit('playback:starting', STARTING);
    await vi.waitFor(() => expect(store.get(onlineFailuresAtom)).toHaveLength(1));
    expect(store.get(onlineSkipAtom)).toBeNull();
    host.emit('playback:trackChanged', makeTrack());
    await vi.waitFor(() => expect(store.get(onlineSkipAtom)?.ref.id).toBe('7'));
    service.dismissSkip();
    expect(store.get(onlineSkipAtom)).toBeNull();
  });

  describe('失败发生时它正是「正在播」的那首', () => {
    // fb2k 打开失败时先报它换了曲，下一首打开完才报下一次换曲：失败先记着，换成别的在线曲目才认定被跳过
    const NOW = 200_000;
    const failed = (id: string, at = NOW - 1000) => ({ ...failure(at, id), at });
    const answers = (): MusicStreamFailures[] => [
      { latest: NOW, items: [failed('9')], sources: [] },
      { latest: NOW, items: [], sources: [] },
    ];

    it('下一次换曲时「正在播」换成别的在线曲目，才认定它被跳过', async () => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      const queue = answers();
      const { host, store, client, playing } = setup(async () => queue.shift() ?? NONE);
      store.set(playing, 'wy:9');
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(store.get(onlineFailuresAtom)).toHaveLength(1));
      expect(store.get(onlineSkipAtom)).toBeNull();
      vi.setSystemTime(NOW + 12_000);
      store.set(playing, 'wy:10');
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(store.get(onlineSkipAtom)?.ref.id).toBe('9'));
    });

    it('还在播它、停了播放、或隔了太久，都不算被跳过', async () => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      const queue = [...answers(), ...answers().slice(1), ...answers().slice(1)];
      const { host, store, client, playing } = setup(async () => queue.shift() ?? NONE);
      store.set(playing, 'wy:9');
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(store.get(onlineFailuresAtom)).toHaveLength(1));
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(2));
      expect(store.get(onlineSkipAtom)).toBeNull();
      host.emit('playback:stopped', { reason: 'user' });
      await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(3));
      store.set(playing, 'wy:10');
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(4));
      expect(store.get(onlineSkipAtom)).toBeNull();
    });

    it('隔了 30 秒以上才换曲，不再为这次失败提示', async () => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      const queue = answers();
      const { host, store, client, playing } = setup(async () => queue.shift() ?? NONE);
      store.set(playing, 'wy:9');
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(store.get(onlineFailuresAtom)).toHaveLength(1));
      vi.setSystemTime(NOW + 31_000);
      store.set(playing, 'wy:10');
      host.emit('playback:trackChanged', makeTrack());
      await vi.waitFor(() => expect(client.failures).toHaveBeenCalledTimes(2));
      expect(store.get(onlineSkipAtom)).toBeNull();
    });
  });

  it('记下补全取到的曲目，之后一条不是补全的记录就撤掉', async () => {
    const answers: MusicStreamFailures[] = [
      { latest: 2, items: [], sources: [source(1, '7', true), source(2, '8', true)] },
      { latest: 3, items: [], sources: [source(3, '7', false)] },
    ];
    const { host, store } = setup(async () => answers.shift() ?? NONE);
    expect([...store.get(onlineUnblockedAtom)]).toEqual([]);
    host.emit('playback:trackChanged', makeTrack());
    await vi.waitFor(() => expect([...store.get(onlineUnblockedAtom)]).toEqual(['wy:7', 'wy:8']));
    host.emit('playback:trackChanged', makeTrack());
    await vi.waitFor(() => expect([...store.get(onlineUnblockedAtom)]).toEqual(['wy:8']));
  });

  it('记下读已下载文件的曲目，改读平台的音频后撤掉', async () => {
    const answers: MusicStreamFailures[] = [
      { latest: 1, items: [], sources: [{ ...source(1, '7', false), local: true }] },
      { latest: 2, items: [], sources: [source(2, '7', false)] },
    ];
    const { host, store } = setup(async () => answers.shift() ?? NONE);
    host.emit('playback:trackChanged', makeTrack());
    await vi.waitFor(() => expect([...store.get(onlineLocalAtom)]).toEqual(['wy:7']));
    expect([...store.get(onlineUnblockedAtom)]).toEqual([]);
    host.emit('playback:trackChanged', makeTrack());
    await vi.waitFor(() => expect([...store.get(onlineLocalAtom)]).toEqual([]));
  });

  it('页面载入时已在播放的一首也认得出读的是已下载文件；那之前的失败不算', async () => {
    const { store, playing, client, list } = setup(async () => ({
      latest: 2,
      items: [failure(1, '9')],
      sources: [{ ...source(2, '7', false), local: true }],
    }));
    store.set(playing, 'wy:7');
    await vi.waitFor(() => expect([...store.get(onlineLocalAtom)]).toEqual(['wy:7']));
    expect(client.failures.mock.calls[0]?.[0]).toBe(0);
    expect(list()).toEqual([]);
    expect(store.get(onlineSkipAtom)).toBeNull();
  });

  it('失败原因按失败码写；没列的写笼统的「无法播放」', () => {
    expect(failureReasonKey('membership-required')).toBe('online.reason.membership');
    expect(failureReasonKey('license-refused')).toBe('online.reason.license');
    expect(failureReasonKey('unblock-missing')).toBe('online.reason.unblockMissing');
    expect(failureReasonKey('invalid-request')).toBe('online.reason.other');
  });

  it('在线音源服务没就绪时，队列里它的曲目写没就绪的具体原因', () => {
    const t = createTranslate(zhCN, {});
    const ref = { platform: 'kw' as const, id: '1' };
    expect(failureReason(t, { code: 'not-configured', ref })).toBe('在线音源服务尚未配置');
    expect(failureReason(t, { code: 'invalid-config', ref })).toBe('在线音源服务的配置无效');
    expect(failureReason(t, { code: 'catalog-unavailable', ref })).toBe(
      '在线音源服务的曲目记录不可用',
    );
  });

  it('超时、连不上、限流、会员、播放许可、登录与安全验证的原因写失败那首所在的平台；别的原因不带平台名', () => {
    const t = createTranslate(zhCN, {});
    const at = (platform: 'wy' | 'tx' | 'kw' | 'kg') => ({ platform, id: '1' });
    expect(failureReason(t, { code: 'timeout', ref: at('kw') })).toBe('酷我没有及时答复');
    expect(failureReason(t, { code: 'upstream-unavailable', ref: at('kg') })).toBe('无法连接酷狗');
    expect(failureReason(t, { code: 'rate-limited', ref: at('wy') })).toBe(
      '网易云提示请求过于频繁',
    );
    expect(failureReason(t, { code: 'membership-required', ref: at('tx') })).toBe(
      'QQ 音乐会员才能播放',
    );
    expect(failureReason(t, { code: 'license-refused', ref: at('tx') })).toBe(
      'QQ 音乐播放许可未通过，设备数量可能已达上限',
    );
    expect(failureReason(t, { code: 'authentication', ref: at('tx') })).toBe('QQ 音乐登录已失效');
    expect(failureReason(t, { code: 'verification-required', ref: at('kg') })).toBe(
      '酷狗要求安全验证',
    );
    expect(failureReason(t, { code: 'unplayable', ref: at('kw') })).toBe('没有可播放的音源');
    const english = createTranslate(en, {});
    expect(failureReason(english, { code: 'timeout', ref: at('kw') })).toBe(
      'Kuwo did not respond in time',
    );
  });
});

const nextTask = () => new Promise<void>((done) => setTimeout(done, 0));

async function sequence() {
  vi.useFakeTimers({ now: 100_000, toFake: ['Date'] });
  const host = installFakeHost();
  const store = createStore();
  const playback = startPlayback(store, host.fb);
  const failures: MusicStreamFailures['items'][number][] = [];
  let serial = Date.now();
  let wait: Promise<void> | undefined;
  const client: Pick<MusicClient, 'failures'> = {
    async failures(after) {
      await wait;
      return { latest: serial, items: failures.filter((item) => item.seq > after), sources: [] };
    },
  };
  const guard = startOnlineFailures(store, client, host.fb);
  onTestFinished(() => {
    guard.dispose();
    playback.dispose();
  });
  await playback.ready;
  await nextTask();
  const track = (id: string) =>
    makeTrack({ path: onlineAddress(50580, { platform: 'am', id }, '320k') ?? '' });
  const position = (id: string, seconds = 0) => ({
    success: true as const,
    position: seconds,
    duration: 180,
    subsong: 0,
    path: track(id).path,
    hostTime: Date.now(),
  });
  const reject = (
    id: string,
    code: MusicStreamFailures['items'][number]['code'] = 'authentication',
  ) => {
    serial = Math.max(serial + 1, Date.now());
    failures.push({ seq: serial, at: Date.now(), ref: { platform: 'am', id }, code });
  };
  let stopped = false;
  host.answer('playback.stop', () => {
    stopped = true;
    host.emit('playback:stopped', { reason: 'user' });
    host.emit('playback:stateChanged', {
      state: 'stopped',
      position: 0,
      duration: 0,
      canSeek: false,
      hostTime: Date.now(),
    });
    return { success: true };
  });
  const open = (id: string, failed = true) => {
    vi.setSystemTime(Date.now() + 70);
    host.emit('playback:stopped', { reason: 'starting_another' });
    if (failed) reject(id);
    host.answer('playback.getPosition', position(id));
    host.emit('playback:trackChanged', track(id));
    host.emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      duration: 180,
      canSeek: true,
      hostTime: Date.now(),
    });
    host.emit('playback:timeHighRes', { position: 0, hostTime: Date.now() });
  };
  /** 打不开、由静音代替的一首：宿主报出静音的时长，并且有进度 */
  const openSilent = async (id: string) => {
    vi.setSystemTime(Date.now() + 700);
    host.emit('playback:stopped', { reason: 'starting_another' });
    reject(id);
    const at = { position: 0.2, duration: SILENT_SECONDS };
    host.answer('playback.getPosition', { ...position(id), ...at });
    host.emit('playback:trackChanged', { ...track(id), duration: SILENT_SECONDS });
    host.emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      duration: SILENT_SECONDS,
      canSeek: true,
      hostTime: Date.now(),
    });
    await nextTask();
    host.emit('playback:timeHighRes', { position: 0.2, hostTime: Date.now() });
    await nextTask();
  };
  const progress = (seconds: number) =>
    host.emit('playback:timeHighRes', { position: seconds, hostTime: Date.now() });
  host.emit('playback:starting', { command: 'play', paused: false });
  return {
    store,
    host,
    guard,
    track,
    position,
    open,
    openSilent,
    progress,
    reject,
    stopped: () => stopped,
    notice: () => store.get(onlineSkipAtom),
    refused: () => store.get(onlineRefusedAtom),
    holdFailures() {
      let release!: () => void;
      wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

describe('打不开的曲目由静音代替', () => {
  it('静音放完换到下一首时提示跳过，换到本地文件也一样', async () => {
    const q = await sequence();
    await q.openSilent('1');
    expect(q.notice()).toBeNull();
    q.host.emit('playback:trackChanged', makeTrack());
    expect(q.notice()).toMatchObject({ ref: { id: '1' }, code: 'authentication' });
    expect(q.notice()?.stopped).toBeUndefined();
  });

  it('静音有进度也不算起播成功：连续三首仍停止', async () => {
    const q = await sequence();
    await q.openSilent('1');
    await q.openSilent('2');
    expect(q.stopped()).toBe(false);
    await q.openSilent('3');
    await vi.waitFor(() => expect(q.stopped()).toBe(true));
    expect(q.notice()).toMatchObject({ ref: { id: '3' }, stopped: true });
  });

  it('单曲循环打不开的一首：重新打开一次就停止，写明这一首的原因', async () => {
    const q = await sequence();
    await q.openSilent('1');
    expect(q.stopped()).toBe(false);
    await q.openSilent('1');
    await vi.waitFor(() => expect(q.stopped()).toBe(true));
    expect(q.refused()).toMatchObject({ ref: { id: '1' }, code: 'authentication' });
    expect(q.notice()).toBeNull();
  });

  it('列表最后一首打不开：放完停下时写明原因', async () => {
    const q = await sequence();
    q.open('1', false);
    q.progress(10);
    await q.openSilent('2');
    q.host.emit('playback:stopped', { reason: 'eof' });
    expect(q.refused()).toMatchObject({ ref: { id: '2' }, code: 'authentication' });
  });
});

describe('连续打开失败保护', () => {
  it('连续三首认证失败才停止，保留最后的失败原因，普通跳过仍能向后找歌', async () => {
    const q = await sequence();
    q.open('1');
    await nextTask();
    q.open('2');
    await nextTask();
    expect(q.stopped()).toBe(false);
    q.open('3');
    await vi.waitFor(() =>
      expect(q.notice()).toMatchObject({ ref: { id: '3' }, code: 'authentication', stopped: true }),
    );
    expect(q.stopped()).toBe(true);
    expect(q.store.get(playbackAtom).state).toBe('stopped');
  });

  it('第三首换曲通知早于失败时补读，不等第四首才停止', async () => {
    const q = await sequence();
    q.open('1');
    q.open('2');
    q.open('3', false);
    await nextTask();
    expect(q.stopped()).toBe(false);
    q.reject('3');
    await vi.waitFor(() => expect(q.stopped()).toBe(true));
    expect(q.notice()?.stopped).toBe(true);
  });

  it('故障记录先于集中到达的换曲通知时仍能逐一匹配', async () => {
    const q = await sequence();
    for (const id of ['1', '2', '3']) {
      vi.setSystemTime(Date.now() + 40);
      q.reject(id);
    }
    q.open('1', false);
    q.open('2', false);
    q.open('3', false);
    await vi.waitFor(() => expect(q.stopped()).toBe(true));
  });

  it('后端把多首失败一起返回时仍按实际换曲顺序停止', async () => {
    const q = await sequence();
    const release = q.holdFailures();
    q.open('1');
    q.open('2');
    q.open('3');
    release();
    await vi.waitFor(() => expect(q.stopped()).toBe(true));
    expect(q.notice()?.stopped).toBe(true);
  });

  it('同一首的重复范围失败和没有换到的后台失败不能凑成连续三首', async () => {
    const q = await sequence();
    q.open('1');
    q.reject('1');
    q.reject('98');
    q.reject('99');
    q.open('1');
    q.open('2');
    await nextTask();
    expect(q.stopped()).toBe(false);
    q.open('3');
    await vi.waitFor(() => expect(q.stopped()).toBe(true));
  });

  it.each(['有进度', '手动切歌', '暂停', '用户停止', '本地文件', '定位', '间隔过长'])(
    '%s 后从下一次失败重新计数',
    async (mode) => {
      const q = await sequence();
      q.open('1');
      q.open('2');
      await nextTask();
      if (mode === '有进度') q.progress(1);
      if (mode === '手动切歌') noteSkip(q.store, 'next');
      if (mode === '暂停') q.host.emit('playback:paused', { paused: true });
      if (mode === '用户停止') q.host.emit('playback:stopped', { reason: 'user' });
      if (mode === '本地文件') q.host.emit('playback:trackChanged', makeTrack());
      if (mode === '定位') q.host.emit('playback:seeked', { position: 30, hostTime: Date.now() });
      if (mode === '间隔过长') vi.setSystemTime(Date.now() + 35_000);
      vi.useFakeTimers({ now: Date.now() });
      q.open('3');
      await vi.advanceTimersByTimeAsync(1200);
      expect(q.stopped()).toBe(false);
    },
  );

  it('没有匹配失败的在线曲目会中断连续失败，不能把别的入队失败补进来', async () => {
    const q = await sequence();
    q.open('1');
    q.open('2');
    q.open('3', false);
    q.reject('90');
    vi.useFakeTimers({ now: Date.now() });
    q.open('4');
    await vi.advanceTimersByTimeAsync(1200);
    expect(q.stopped()).toBe(false);
  });

  it('失败答复迟到时，已切到正常曲目就不再停播', async () => {
    const q = await sequence();
    const release = q.holdFailures();
    q.open('1');
    q.open('2');
    q.open('3');
    q.open('4', false);
    q.progress(1);
    vi.useFakeTimers({ now: Date.now() });
    release();
    await vi.advanceTimersByTimeAsync(1200);
    expect(q.stopped()).toBe(false);
    expect(q.store.get(playbackAtom).track?.path).toBe(q.track('4').path);
  });

  it('第三首的入队探测先失败，实际播放随即走出进度时不能误停', async () => {
    const q = await sequence();
    q.open('1');
    q.open('2');
    q.reject('3');
    vi.useFakeTimers({ now: Date.now() });
    q.open('3', false);
    await vi.advanceTimersByTimeAsync(100);
    q.progress(0.1);
    await vi.advanceTimersByTimeAsync(1200);
    expect(q.stopped()).toBe(false);
    expect(q.store.get(playbackAtom).position).toBe(0.1);
  });

  it('取消的请求不计失败，后面连续三首网络故障仍能停止', async () => {
    const q = await sequence();
    vi.useFakeTimers({ now: Date.now() });
    q.open('1');
    q.open('2');
    q.open('3', false);
    q.reject('3', 'cancelled');
    await vi.advanceTimersByTimeAsync(1200);
    expect(q.stopped()).toBe(false);
    for (const id of ['4', '5', '6']) {
      q.open(id, false);
      q.reject(id, 'upstream-unavailable');
    }
    await vi.advanceTimersByTimeAsync(500);
    expect(q.notice()).toMatchObject({ stopped: true, code: 'upstream-unavailable' });
  });

  it('宿主拒绝停止命令时不误报已经停止', async () => {
    const q = await sequence();
    vi.useFakeTimers({ now: Date.now() });
    q.host.answer('playback.stop', hostFailure('OPERATION_FAILED'));
    for (const id of ['1', '2', '3']) q.open(id);
    await vi.advanceTimersByTimeAsync(1200);
    expect(q.notice()?.stopped).not.toBe(true);
    expect(q.store.get(playbackAtom).state).toBe('playing');
  });

  it('密集换曲期间只观察一次起播进度，连续失败不能无限推迟停止', async () => {
    const q = await sequence();
    vi.useFakeTimers({ now: Date.now() });
    for (let i = 1; i <= 8 && !q.stopped(); i++) {
      q.open(String(i));
      await vi.advanceTimersByTimeAsync(60);
    }
    expect(q.stopped()).toBe(true);
    expect(q.notice()?.stopped).toBe(true);
  });

  it.each(['宿主已换曲', '进度已前进', '刚开始播放', '已开始打开下一首', '暂停', '已释放'])(
    '停止前核对位置期间%s，丢弃旧判断',
    async (mode) => {
      const q = await sequence();
      const release = q.holdFailures();
      q.open('1');
      q.open('2');
      q.open('3');
      // 先让播放服务读完换曲后的初始位置，再单独扣住停止前的位置核对
      await nextTask();
      const held = q.host.hold('playback.getPosition');
      release();
      await vi.waitFor(() => expect(held.pending.length).toBeGreaterThan(0));
      if (mode === '暂停') q.host.emit('playback:paused', { paused: true });
      if (mode === '刚开始播放') q.progress(0.1);
      if (mode === '已开始打开下一首')
        q.host.emit('playback:stopped', { reason: 'starting_another' });
      if (mode === '已释放') q.guard.dispose();
      held.respond(0, q.position(mode === '宿主已换曲' ? '4' : '3', mode === '进度已前进' ? 2 : 0));
      held.release();
      await nextTask();
      expect(q.stopped()).toBe(false);
      expect(q.notice()?.stopped).not.toBe(true);
    },
  );
});
