import { guidOf } from '../../../../fixtures/fakePlaylists.ts';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import {
  earlierPlaysFailedAtom,
  queueHistoryAtom,
  startQueueReview,
  queueReviewAtom,
} from '../../../../../src/playback/queue/review/queueReview.ts';
import { makeTrack } from '../../../../fixtures/tracks.ts';
import { installFakeHost } from '../../../../fixtures/unitHost.ts';

import type { ListenEntry } from '../../../../../src/server/listenHistoryProtocol.ts';

const track = (index: number) =>
  makeTrack({ path: `file://E:/Music/${index}.flac`, title: `曲目 ${index}` });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function setup(holdInitial = false) {
  const host = installFakeHost({
    answers: {
      playback: {
        getCurrentTrack: { success: true, found: true, track: track(0) },
      },
    },
  });
  const store = createStore();
  const held = holdInitial ? host.hold('playback.getCurrentTrack') : null;
  const service = startQueueReview(store, host.fb);
  const view = () => store.get(queueReviewAtom);
  const titles = () => view().rows.map((row) => row.track.title);
  const change = (...indices: number[]) =>
    indices.forEach((index) => host.emit('playback:trackChanged', track(index)));
  return { host, store, held, service, view, titles, change };
}

describe('唯一播放历史', () => {
  it('初读只建立当前，重复通知与单曲循环不添加历史', async () => {
    const s = setup();
    await s.service.ready;
    s.change(0, 0, 0);
    expect(s.view().total).toBe(0);
    expect(s.view().current).toBe(track(0).handle);
    s.change(1, 8);
    expect(s.titles()).toEqual(['曲目 0', '曲目 1']);
    s.service.dispose();
  });
  it('反复往返按最近一次离开排序，同曲去重且排除当前', async () => {
    const s = setup();
    await s.service.ready;
    s.change(1, 2);
    const firstKey = s.view().rows[1]?.key;
    s.change(1);
    expect(s.titles()).toEqual(['曲目 0', '曲目 2']);
    expect(s.view().direction).toBe('backward');
    s.change(2);
    expect(s.titles()).toEqual(['曲目 0', '曲目 1']);
    expect(s.view().rows[1]?.key).toBe(firstKey);
    s.service.dispose();
  });
  it('跳播十万首不补造历史，也不读取来源坐标或列表', async () => {
    const s = setup();
    await s.service.ready;
    s.change(100000, 1, 100000);
    expect(s.titles()).toEqual(['曲目 0', '曲目 1']);
    expect(s.host.callsTo('playback.getCurrentTrackIndex')).toHaveLength(0);
    expect(s.host.callsTo('playlist.getTracks')).toHaveLength(0);
    s.service.dispose();
  });
  it('命令、暂停与恢复都不表示换曲', async () => {
    const s = setup();
    await s.service.ready;
    s.host.emit('playback:starting', { command: 'next', paused: false });
    s.host.emit('playback:paused', { paused: true });
    s.host.emit('playback:paused', { paused: false });
    expect(s.view().total).toBe(0);
    s.service.dispose();
  });
  it('中间停止后重复同曲不增加，真实停止只结算一次', async () => {
    const s = setup();
    await s.service.ready;
    s.host.emit('playback:stopped', { reason: 'starting_another' });
    s.change(0);
    expect(s.view().total).toBe(0);
    s.host.emit('playback:stopped', { reason: 'user' });
    s.host.emit('playback:stopped', { reason: 'eof' });
    expect(s.titles()).toEqual(['曲目 0']);
    expect(s.view().current).toBeNull();
    s.change(0);
    expect(s.view().total).toBe(0);
    s.service.dispose();
  });
  it('列表编辑、移除、回绕均不清空真实历史', async () => {
    const s = setup();
    await s.service.ready;
    s.change(1, 2);
    s.host.emit('playlist:itemsAdded', {
      playlistGuid: guidOf(0),
      playlist: 0,
      start: 3,
      count: 1,
      contentVersion: '1',
    });
    s.host.emit('playlist:removed', { oldCount: 1, newCount: 0, indices: [0], guids: [guidOf(0)] });
    expect(s.titles()).toEqual(['曲目 0', '曲目 1']);
    s.change(0);
    expect(s.titles()).toEqual(['曲目 1', '曲目 2']);
    s.service.dispose();
  });
  it('同名文件与同文件不同 subsong 各自保留', async () => {
    const s = setup();
    await s.service.ready;
    const a = makeTrack({ path: 'file://E:/a.cue', title: '同名', subsong: 1 });
    const b = makeTrack({ path: 'file://E:/a.cue', title: '同名', subsong: 2 });
    const c = makeTrack({ path: 'file://E:/b.flac', title: '同名' });
    for (const t of [a, b, c, track(0)]) s.host.emit('playback:trackChanged', t);
    expect(s.view().rows.map((row) => row.track.handle)).toEqual([a.handle, b.handle, c.handle]);
    s.service.dispose();
  });
  it('同曲重复事件刷新资料，下一次离开记住最新信息', async () => {
    const s = setup();
    await s.service.ready;
    s.host.emit('playback:trackChanged', { ...track(0), title: '更新标题' });
    s.change(1);
    expect(s.titles()).toEqual(['更新标题']);
    s.service.dispose();
  });
  it('快速连续事件同步结算，旧初读不能覆盖事件', async () => {
    const s = setup(true);
    await tick();
    s.change(1, 2, 3, 2);
    s.held?.respond(0, { success: true, found: true, track: track(0) });
    await s.service.ready;
    expect(s.titles()).toEqual(['曲目 1', '曲目 3']);
    expect(s.view().current).toBe(track(2).handle);
    s.service.dispose();
  });
  it('停止事件使未完成的初读作废', async () => {
    const s = setup(true);
    await tick();
    s.host.emit('playback:stopped', { reason: 'user' });
    s.held?.respond(0, { success: true, found: true, track: track(0) });
    await s.service.ready;
    s.change(1, 2);
    expect(s.titles()).toEqual(['曲目 1']);
    s.service.dispose();
  });
  it('初读失败可由后续事件恢复', async () => {
    const s = setup(true);
    await tick();
    s.held?.respond(0, { success: false, code: 'NOT_FOUND', error: '无曲目' });
    await s.service.ready;
    s.change(1, 2);
    expect(s.titles()).toEqual(['曲目 1']);
    s.service.dispose();
  });
  it('释放后忽略未完成初读与宿主事件', async () => {
    const s = setup(true);
    await tick();
    const before = s.view();
    s.service.dispose();
    s.held?.respond(0, { success: true, found: true, track: track(0) });
    await s.service.ready;
    s.change(1, 2);
    expect(s.view()).toBe(before);
  });
});

describe('历史页的各行', () => {
  const listen = (index: number, at: number): ListenEntry => ({
    at,
    track: { kind: 'local', path: track(index).path, subsong: 0 },
    title: `曲目 ${index}`,
    artists: ['甲', '乙'],
    album: '专辑',
    duration: 200,
    source: null,
  });
  async function setupHistory(recent: () => Promise<readonly ListenEntry[]>, port = 8000) {
    const host = installFakeHost({
      answers: {
        playback: { getCurrentTrack: { success: true, found: true, track: track(0) } },
      },
    });
    const store = createStore();
    let time = 1000;
    const listening = atom<number | null>(port || null);
    const listens = {
      port: listening,
      recent,
      path: (ref: { id: string }) => (ref.id === '放不了' ? null : `online:${ref.id}`),
    };
    const service = startQueueReview(store, host.fb, listens, () => time);
    await service.ready;
    const change = (index: number, at: number) => {
      time = at;
      host.emit('playback:trackChanged', track(index));
    };
    const rows = () => store.get(queueHistoryAtom).map((row) => [row.track.title, row.at]);
    return { store, service, change, rows, port: listening };
  }

  it('本次运行的在前、以前的在后，都从新到旧；同一首只留最近一次，不列放不了的在线曲目', async () => {
    const online = (id: string, at: number): ListenEntry => ({
      ...listen(0, at),
      track: { kind: 'online', ref: { platform: 'wy', id } },
      title: `在线 ${id}`,
    });
    const s = await setupHistory(async () => [
      // 本次运行里记下的，已由播放事件列出
      listen(1, 2500),
      listen(1, 900),
      online('放不了', 850),
      online('a', 800),
      listen(5, 700),
      listen(5, 600),
    ]);
    s.change(1, 2000);
    s.change(2, 3000);
    await s.service.readEarlier();
    expect(s.rows()).toEqual([
      ['曲目 1', 2000],
      ['曲目 0', 1000],
      ['在线 a', 800],
      ['曲目 5', 700],
    ]);
    s.service.dispose();
  });

  it('读取失败时留着上次读到的并标出不全，重读成功后恢复；本地服务没连上时等连上再读', async () => {
    let fail = false;
    const s = await setupHistory(() =>
      fail ? Promise.reject(new Error('读不出')) : Promise.resolve([listen(5, 700)]),
    );
    await s.service.readEarlier();
    fail = true;
    await s.service.readEarlier();
    expect(s.rows()).toEqual([['曲目 5', 700]]);
    expect(s.store.get(earlierPlaysFailedAtom)).toBe(true);
    fail = false;
    await s.service.readEarlier();
    expect(s.store.get(earlierPlaysFailedAtom)).toBe(false);
    s.service.dispose();

    const none = await setupHistory(async () => [listen(5, 700)], 0);
    await none.service.readEarlier();
    expect(none.rows()).toEqual([]);
    none.store.set(none.port, 8001);
    await tick();
    expect(none.rows()).toEqual([['曲目 5', 700]]);
    none.service.dispose();
  });
});
