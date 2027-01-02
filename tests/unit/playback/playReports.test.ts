import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import { onlineListSubject } from '../../../src/nav/places.ts';
import { startPlayback } from '../../../src/playback/playback.ts';
import { startPlaybackSource } from '../../../src/playback/playbackSource.ts';
import { startPlayReports } from '../../../src/playback/playReports.ts';
import type { MusicPlayReport } from '../../../src/server/musicPlayReport.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { playedRow, trackRow } from '../../fixtures/libraryRows.ts';
import { musicStatusRead, musicStatusSources } from '../../fixtures/music.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const online = (id: string, quality: '320k' | 'flac' = '320k') =>
  trackRow('', id, {
    path: onlineAddress(5000, { platform: 'wy', id }, quality) ?? '',
    duration: 200,
  });

async function setup({ signedIn = true, heard = true } = {}) {
  installPrefStorage(null);
  const host = installFakeHost();
  const store = createStore();
  const playback = startPlayback(store, host.fb);
  const source = startPlaybackSource(store, host.fb);
  await Promise.all([playback.ready, source.ready]);
  let time = 1_000_000;
  const reportPlay = vi.fn<(report: MusicPlayReport) => Promise<void>>(async () => {});
  const [wy] = musicStatusSources(['wy']);
  if (!wy) throw new Error('替身应当给出网易云');
  const status = musicStatusRead([
    {
      ...wy,
      account: signedIn ? { nickname: '听众', vip: null } : null,
      capabilities: { ...wy.capabilities, playReports: true },
    },
  ]);
  const reports = startPlayReports(
    store,
    {
      client: { reportPlay },
      status: { state: atom(status) },
      failures: { checkListen: () => heard },
    },
    host.fb,
    () => time,
  );
  onTestFinished(() => {
    reports.dispose();
    source.dispose();
    playback.dispose();
  });
  reports.setEnabled('wy', true);
  return {
    host,
    store,
    playback,
    source,
    reports,
    sent: async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return reportPlay.mock.calls.map(([report]) => report);
    },
    wait: (seconds: number) => (time += seconds * 1000),
  };
}

describe('把播放计入平台账号', () => {
  it('宿主计入播放的那首在结束时上报：时长扣掉暂停，带上起播的专辑', async () => {
    const { host, source, sent, wait } = await setup();
    host.emit('playback:trackChanged', online('1'));
    source.record({
      kind: 'onlineAlbum',
      subject: onlineListSubject({
        kind: 'album',
        ref: { platform: 'wy', id: '9' },
        title: '专辑',
      }),
      name: '专辑',
    });
    wait(40);
    host.emit('playback:paused', { paused: true });
    wait(300);
    host.emit('playback:paused', { paused: false });
    wait(30);
    host.emit('playback:itemPlayed', playedRow(online('1')));
    wait(20);
    expect(await sent()).toEqual([]);
    host.emit('playback:trackChanged', online('2'));
    expect(await sent()).toEqual([
      {
        ref: { platform: 'wy', id: '1' },
        startedAt: 1_000_000,
        listenedMs: 90_000,
        durationMs: 200_000,
        origin: { kind: 'album', id: '9' },
      },
    ]);
  });

  it('宿主没计入的、静音代替的、MV 与本地曲目都不上报', async () => {
    const skipped = await setup();
    skipped.host.emit('playback:trackChanged', online('1'));
    skipped.wait(30);
    for (const track of [online('mv_5'), trackRow('Album', 'Song')]) {
      skipped.host.emit('playback:trackChanged', track);
      skipped.wait(100);
      skipped.host.emit('playback:itemPlayed', playedRow(track));
    }
    skipped.host.emit('playback:stopped', { reason: 'user' });
    expect(await skipped.sent()).toEqual([]);

    const silent = await setup({ heard: false });
    silent.host.emit('playback:trackChanged', online('1'));
    silent.wait(100);
    silent.host.emit('playback:itemPlayed', playedRow(online('1')));
    silent.host.emit('playback:stopped', { reason: 'eof' });
    expect(await silent.sent()).toEqual([]);
  });

  it('关着或没登录时不上报', async () => {
    const off = await setup();
    const signedOut = await setup({ signedIn: false });
    off.reports.setEnabled('wy', false);
    for (const { host, wait } of [off, signedOut]) {
      host.emit('playback:trackChanged', online('1'));
      wait(100);
      host.emit('playback:itemPlayed', playedRow(online('1')));
      host.emit('playback:stopped', { reason: 'user' });
    }
    expect(await off.sent()).toEqual([]);
    expect(await signedOut.sent()).toEqual([]);
  });

  it('换音质在原位重开仍是同一次播放，收听时长不超过整首', async () => {
    const { host, playback, sent, wait } = await setup();
    host.emit('playback:trackChanged', online('1'));
    wait(150);
    host.emit('playback:itemPlayed', playedRow(online('1')));
    const release = playback.holdPosition(150);
    host.emit('playback:stopped', { reason: 'starting_another' });
    host.emit('playback:starting', { command: 'play', paused: false });
    wait(5);
    host.emit('playback:trackChanged', online('1', 'flac'));
    release(false);
    wait(60);
    expect(await sent()).toEqual([]);
    host.emit('playback:stopped', { reason: 'eof' });
    expect(await sent()).toMatchObject([{ startedAt: 1_000_000, listenedMs: 200_000 }]);
  });

  it('短曲目的计数晚于换曲到达时仍算上一首', async () => {
    const { host, sent, wait } = await setup();
    host.emit('playback:trackChanged', online('1'));
    wait(40);
    host.emit('playback:trackChanged', online('2'));
    host.emit('playback:itemPlayed', playedRow(online('1')));
    wait(1);
    host.emit('playback:stopped', { reason: 'user' });
    expect(await sent()).toMatchObject([{ ref: { id: '1' }, listenedMs: 40_000 }]);
  });
});
