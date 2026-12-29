import { createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { createUndoOffers, undoOfferAtom } from '../../../src/track/playlistUndo.ts';
import { guidOf } from '../../fixtures/fakePlaylists.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

// 写进播放列表之后的那条「撤销」：宿主的撤销作用于列表最近的一步，提示只在列表停在写入后的版本时有效

const LIST = guidOf(0);

function setup() {
  const host = installFakeHost();
  let version = 'v1';
  host.answer('playlist.getSelection', () => ({
    success: true,
    items: [],
    count: 0,
    playlist: 0,
    playlistGuid: LIST,
    contentVersion: version,
  }));
  host.answer('playlist.undo', { success: true });
  const store = createStore();
  const failed = vi.fn();
  const offers = createUndoOffers(store, host.fb, failed);
  return {
    host,
    offers,
    failed,
    current: () => store.get(undoOfferAtom),
    change(next: string) {
      version = next;
      host.emit('playlist:itemsAdded', {
        playlist: 0,
        playlistGuid: LIST,
        start: 0,
        count: 1,
        contentVersion: next,
      });
    },
  };
}

describe('createUndoOffers', () => {
  it('列表没再变时撤销的是这一步：宿主收到撤销，提示收起', async () => {
    const s = setup();
    await s.offers.offer('sent', LIST, 3);
    expect(s.current()).toMatchObject({ kind: 'sent', guid: LIST, count: 3 });
    expect(await s.current()?.undo()).toBe(true);
    expect(s.host.callsTo('playlist.undo')).toMatchObject([{ playlistGuid: LIST }]);
    expect(s.current()).toBeNull();
    expect(s.failed).not.toHaveBeenCalled();
  });

  it('列表之后又有改动就撤下提示，不再撤销；点撤销前版本已变时也不撤', async () => {
    const s = setup();
    await s.offers.offer('removed', LIST, 2);
    s.change('v2');
    expect(s.current()).toBeNull();

    await s.offers.offer('removed', LIST, 2);
    const offer = s.current();
    s.host.answer('playlist.getSelection', {
      success: true,
      items: [],
      count: 0,
      playlist: 0,
      playlistGuid: LIST,
      contentVersion: 'v3',
    });
    expect(await offer?.undo()).toBe(false);
    expect(s.host.callsTo('playlist.undo')).toEqual([]);
    expect(s.current()).toBeNull();
  });

  it('后登记的顶掉先前的；宿主没办成撤销时通知写入方', async () => {
    const s = setup();
    await s.offers.offer('sent', LIST, 1);
    const first = s.current();
    await s.offers.offer('sent', LIST, 4);
    expect(s.current()?.count).toBe(4);
    expect(await first?.undo()).toBe(false);
    s.host.answer('playlist.undo', hostFailure('LOCKED'));
    expect(await s.current()?.undo()).toBe(false);
    expect(s.failed).toHaveBeenCalledTimes(1);
    expect(s.current()).toBeNull();
  });
});
