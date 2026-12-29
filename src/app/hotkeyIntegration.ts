import { fb } from 'foo-webview-sdk/bridge';
import { startGlobalHotkeys, type GlobalHotkeysService } from '../host/globalHotkeys.ts';
import { hostCommand, settle } from '../host/hostCall.ts';
import { miniWindowAtom, type MiniWindowService } from '../host/miniWindow.ts';
import type { Store } from '../kit/store.ts';
import type { PlaybackService } from '../playback/playbackContract.ts';

export interface HotkeyDeps {
  readonly playback: Pick<
    PlaybackService,
    'playOrPause' | 'previous' | 'next' | 'stepVolume' | 'toggleMute'
  >;
  readonly mini: Pick<MiniWindowService, 'enter' | 'leave'>;
}

/** 把全局快捷键的各项操作接到播放、窗口与迷你播放器 */
export function startHotkeyIntegration(
  store: Store,
  { playback, mini }: HotkeyDeps,
): GlobalHotkeysService {
  /** 窗口在前台时最小化，否则显示并置前。最小化与隐藏到托盘的窗口都不在前台 */
  async function toggleWindow(): Promise<void> {
    const state = await settle(() => fb.ui.getState());
    if (!state?.success) return;
    await hostCommand(() => (state.focused ? fb.ui.minimize() : fb.ui.focus()));
  }
  async function toggleMini(): Promise<void> {
    // 切换要读取窗口位置，窗口先要显示出来
    if (!(await hostCommand(() => fb.ui.focus()))) return;
    await (store.get(miniWindowAtom).active ? mini.leave() : mini.enter());
  }
  return startGlobalHotkeys(store, {
    playPause: () => void playback.playOrPause(),
    previous: () => void playback.previous(),
    next: () => void playback.next(),
    volumeUp: () => void playback.stepVolume(true),
    volumeDown: () => void playback.stepVolume(false),
    mute: () => void playback.toggleMute(),
    window: () => void toggleWindow(),
    miniPlayer: () => void toggleMini(),
  });
}
