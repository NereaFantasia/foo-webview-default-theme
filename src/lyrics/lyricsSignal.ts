import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { SPIN_AFTER_MS } from '../kit/spinDelay.ts';
import type { LyricsReady, LyricsSourceName } from './lyricsArchive.ts';
import type { LyricsService } from './lyricsService.ts';

/** 歌词键显示什么：平时的图标、转圈，或刚取到的歌词来自哪里 */
export type LyricsSignal =
  | { readonly kind: 'rest' }
  | { readonly kind: 'searching' }
  | { readonly kind: 'found'; readonly source: LyricsSourceName };

/** 开关制作名单的显示不算换了歌词，按隐藏之前的比 */
const bodyOf = ({ original, content }: LyricsReady) => original ?? content;

const REST: LyricsSignal = { kind: 'rest' };

const signalAtom = atom<LyricsSignal>(REST);
/** 当前曲目的歌词是不是还在取、刚从哪里取到。由 `startLyricsSignal` 写入 */
export const lyricsSignalAtom: Atom<LyricsSignal> = atom((get) => get(signalAtom));

/** 来源标识停留多久，毫秒 */
export const FOUND_MS = 1200;

/**
 * 由歌词状态推出 `lyricsSignalAtom`。
 *
 * 读取满 `SPIN_AFTER_MS` 才转圈。转过圈的，取到后显示来源；同一首重新读取或换用另一份歌词时，
 * 不论快慢都显示来源。没取到、出错与换曲立刻回到平时
 */
export function startLyricsSignal(
  store: Store,
  lyrics: Pick<LyricsService, 'state' | 'subject'>,
): { dispose(): void } {
  let state = store.get(lyrics.state);
  let subject = store.get(lyrics.subject);
  /** 取到后要不要显示来源 */
  let announce = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (signal: LyricsSignal): void => store.set(signalAtom, signal);

  function rest(): void {
    clearTimeout(timer);
    announce = false;
    show(REST);
  }

  function wait(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      announce = true;
      show({ kind: 'searching' });
    }, SPIN_AFTER_MS);
  }

  function follow(): void {
    const next = store.get(lyrics.state);
    if (next === state) return;
    const last = state;
    const target = store.get(lyrics.subject);
    const same = target === subject;
    state = next;
    subject = target;
    if (!same) rest();
    if (next.status === 'loading') {
      // 先读本地再联网是同一次读取，计时不从头来
      if (same && last.status === 'loading') return;
      rest();
      announce = same && last.status !== 'idle' && last.status !== 'waiting';
      wait();
      return;
    }
    if (next.status !== 'ready') {
      rest();
      return;
    }
    const kept = same && last.status === 'ready';
    if (kept && bodyOf(last) === bodyOf(next) && last.source === next.source) return;
    if (!announce && !kept) {
      rest();
      return;
    }
    clearTimeout(timer);
    announce = false;
    show({ kind: 'found', source: next.source });
    timer = setTimeout(rest, FOUND_MS);
  }

  if (state.status === 'loading') wait();
  const off = store.sub(lyrics.state, follow);
  return {
    dispose() {
      off();
      rest();
    },
  };
}
