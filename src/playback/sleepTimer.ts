import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { hostCommand, settle } from '../host/hostCall.ts';
import { localeAtom } from '../i18n/locale.ts';
import { defineLocalPref, ON_OFF } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';

/** 可以选的时长，分钟 */
export const SLEEP_MINUTES = [15, 30, 45, 60, 90, 120] as const;
export type SleepMinutes = (typeof SLEEP_MINUTES)[number];

export interface SleepTimer {
  readonly minutes: SleepMinutes;
  /** 到时间的时刻，Unix 毫秒 */
  readonly endsAt: number;
}

export const SLEEP_FINISH_KEY = 'default-theme.sleep-timer.finish-track.v1';

const finishPref = defineLocalPref<boolean>({ key: SLEEP_FINISH_KEY, fallback: true, ...ON_OFF });
/** 到时间后播完当前曲目再停止，关闭时立即暂停 */
export const sleepFinishTrackAtom: Atom<boolean> = finishPref.atom;
export const chooseSleepFinishTrack = finishPref.set;

const timerAtom = atom<SleepTimer | null>(null);
/** 没有定时的时候是 null。只在本次运行中有效，不保存 */
export const sleepTimerAtom: Atom<SleepTimer | null> = atom((get) => get(timerAtom));

/** 到时间的时刻，按界面语言写成几点几分；没有定时的时候是空串 */
export const sleepEndTextAtom: Atom<string> = atom((get) => {
  const timer = get(timerAtom);
  return timer
    ? new Intl.DateTimeFormat(get(localeAtom).active, {
        hour: '2-digit',
        minute: '2-digit',
      }).format(timer.endsAt)
    : '';
});

/** 超过时刻这么久才触发的定时作废，毫秒。电脑睡眠或页面挂起会推迟计时，恢复后不应中断正在听的音乐 */
const LATE_MS = 5 * 60_000;

export interface SleepTimerFace {
  player: Pick<typeof fb.player, 'getState' | 'pause' | 'setStopAfterCurrent'>;
}

export interface SleepTimerService {
  /** 从现在起重新计时；null 取消 */
  set(minutes: SleepMinutes | null): void;
  dispose(): void;
}

export function startSleepTimer(store: Store, host: SleepTimerFace = fb): SleepTimerService {
  finishPref.load(store);
  store.set(timerAtom, null);
  let pending: ReturnType<typeof setTimeout> | undefined;

  async function expire({ endsAt }: SleepTimer): Promise<void> {
    store.set(timerAtom, null);
    if (Date.now() - endsAt > LATE_MS) return;
    const state = await settle(() => host.player.getState());
    if (!state?.success || state.state !== 'playing') return;
    await hostCommand(() =>
      store.get(sleepFinishTrackAtom) ? host.player.setStopAfterCurrent(true) : host.player.pause(),
    );
  }

  return {
    set(minutes) {
      clearTimeout(pending);
      if (minutes === null) {
        store.set(timerAtom, null);
        return;
      }
      const duration = minutes * 60_000;
      const timer: SleepTimer = { minutes, endsAt: Date.now() + duration };
      store.set(timerAtom, timer);
      pending = setTimeout(() => void expire(timer), duration);
    },
    dispose() {
      clearTimeout(pending);
    },
  };
}

export const sleepTimerKey = serviceKey<SleepTimerService>('sleepTimer');
