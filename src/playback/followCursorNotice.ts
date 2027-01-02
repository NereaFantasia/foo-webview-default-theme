import { fb } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import { hostCommand } from '../host/hostCall.ts';
import { infoMessagesAtom } from '../host/infoCenter.ts';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import type { Store } from '../kit/store.ts';
import { playbackAtom } from './playback.ts';

interface FollowCursorFace {
  readonly config: Pick<typeof fb.config, 'setPlaybackFollowCursor'>;
}

/** 关闭 foobar2000 的「播放跟随光标」。提醒随宿主报来的新值消失，没有关掉时另行提示 */
export async function stopFollowingCursor(
  store: Store,
  host: FollowCursorFace = fb,
): Promise<void> {
  if (!(await hostCommand(() => host.config.setPlaybackFollowCursor(false))))
    store.set(briefNoticeAtom, { text: 'album.commandFailed', intent: 'error' });
}

/** 播放进度达到这个值才出通知，单位秒。通知按播放栏的高度定位，而播放栏在起播之后才显示 */
const SHOW_AT_S = 1;

/** 消息中心有「播放跟随光标」这一条，并且已经播放到 `SHOW_AT_S`；点过「不再提示」时没有这一条 */
const dueAtom = atom((get) => {
  if (!get(infoMessagesAtom).some(({ kind }) => kind === 'playbackFollowsCursor')) return false;
  const { state, position } = get(playbackAtom);
  return state === 'playing' && position >= SHOW_AT_S;
});

/**
 * 「播放跟随光标」开着时，foobar2000 换曲会转到活动列表，不按播放序列继续。除了消息中心的提醒，
 * 页面载入后第一次播放时另出一条通知，只出一次。`ready` 在「不再提示」的记录读回后兑现
 */
export function startFollowCursorNotice(
  store: Store,
  ready: Promise<void>,
  host: FollowCursorFace = fb,
): { dispose(): void } {
  let disposed = false;
  let off = () => {};
  const check = () => {
    if (!store.get(dueAtom)) return;
    off();
    store.set(briefNoticeAtom, {
      text: 'info.followCursorToast',
      intent: 'warning',
      action: {
        label: 'info.followCursorOff',
        run() {
          store.set(briefNoticeAtom, null);
          void stopFollowingCursor(store, host);
        },
      },
    });
  };
  void ready.then(() => {
    if (disposed) return;
    off = store.sub(dueAtom, check);
    check();
  });
  return {
    dispose() {
      disposed = true;
      off();
    },
  };
}
