import { atom, createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { infoMessagesAtom, startInfoCenter } from '../../../src/host/infoCenter.ts';
import { briefNoticeAtom } from '../../../src/kit/briefNotice.ts';
import { startFollowCursorNotice } from '../../../src/playback/followCursorNotice.ts';
import { startPlayback } from '../../../src/playback/playback.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { HOST_VERSION, hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 「播放跟随光标」开着，宿主停着；`dismissed` 时先前点过「不再提示」 */
async function setup({ dismissed = false } = {}) {
  const host = installFakeHost({
    config: dismissed
      ? { 'defaultTheme.infoCenter.dismissed': { playbackFollowsCursor: HOST_VERSION } }
      : {},
  });
  const store = createStore();
  const following = atom<boolean | null>(true);
  const playback = startPlayback(store, host.fb);
  const center = startInfoCenter(
    store,
    {
      playbackFollowsCursor: following,
      playcountMissing: atom(false),
      libraryNotConfigured: atom(false),
    },
    host.fb,
    createMemoryConfigWriter(host.fb),
  );
  const notice = startFollowCursorNotice(store, center.ready, host.fb);
  onTestFinished(() => {
    for (const service of [notice, center, playback]) service.dispose();
  });
  await Promise.all([playback.ready, center.ready]);
  await settle();
  const report = (state: 'playing' | 'paused', position = 2) =>
    host.emit('playback:stateChanged', {
      hostTime: Date.now(),
      state,
      position,
      duration: 200,
      canSeek: true,
    });
  return { host, store, following, center, report, shown: () => store.get(briefNoticeAtom) };
}

it('第一次播放满 1 秒时提示一次，按钮关掉宿主的这一项；之后换曲、暂停再播都不再提示', async () => {
  const { host, report, shown } = await setup();
  report('paused');
  report('playing', 0);
  expect(shown()).toBeNull();
  report('playing');
  expect(shown()).toMatchObject({ text: 'info.followCursorToast' });
  host.answer('config.setPlaybackFollowCursor', { success: true, enabled: false });
  shown()?.action?.run();
  expect(host.callsTo('config.setPlaybackFollowCursor')).toEqual([{ enabled: false }]);
  expect(shown()).toBeNull();

  report('paused');
  report('playing');
  expect(shown()).toBeNull();
});

it('没有关掉时说明操作失败，消息中心的提醒留着', async () => {
  const { host, store, report, shown } = await setup();
  report('playing');
  host.answer('config.setPlaybackFollowCursor', hostFailure('OPERATION_FAILED'));
  shown()?.action?.run();
  await vi.waitFor(() => expect(shown()).toMatchObject({ text: 'album.commandFailed' }));
  expect(store.get(infoMessagesAtom).map(({ kind }) => kind)).toEqual(['playbackFollowsCursor']);
});

it('点过「不再提示」或这一项关着时不提示；播放途中才打开的，打开时提示', async () => {
  const quiet = await setup({ dismissed: true });
  quiet.report('playing');
  expect(quiet.shown()).toBeNull();

  const later = await setup();
  later.store.set(later.following, false);
  later.report('playing');
  expect(later.shown()).toBeNull();
  expect(later.store.get(infoMessagesAtom)).toEqual([]);
  later.store.set(later.following, true);
  expect(later.shown()).toMatchObject({ text: 'info.followCursorToast' });
});
