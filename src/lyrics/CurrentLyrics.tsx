import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo } from 'react';
import { playbackAtom } from '../playback/playback.ts';
import { markCurrentLyricsShown } from './currentLyricsShown.ts';
import { lyricsFontStyle } from './lyricsDisplay.ts';
import type { LyricsCue } from './lyricsTimeline.ts';
import { PreviewText } from './SeekLyrics.tsx';
import styles from './SeekLyrics.module.css';
import { useLyricsTimeline } from './useLyricsTimeline.ts';

/**
 * 正在唱的这一句，下面一行是译文，没有译文时是音译，两者显不显示照主视图的歌词设置。换句时旧句退场、新句进场
 * 没有带时间轴的歌词，以及前奏与间奏期间是空的
 * 挂着期间每一首都要歌词：本地没有的按歌词设置联网取
 */
export function CurrentLyrics() {
  const { lyrics, content, subject, offset, display, timeline, absent } = useLyricsTimeline('main');
  const store = useStore();
  useEffect(() => lyrics.requestPreview(), [lyrics, subject]);
  useEffect(() => (absent ? undefined : markCurrentLyricsShown(store)), [store, absent]);
  // 播放位置约 100 毫秒更新一次，同一句沿用同一个对象，不叫醒组件
  const cueAtom = useMemo(() => {
    let last: LyricsCue | null = null;
    return atom((get) => {
      const cue = timeline?.at((get(playbackAtom).position - offset) * 1000) ?? null;
      if (cue?.id !== last?.id) last = cue;
      return last;
    });
  }, [timeline, offset]);
  const cue = useAtomValueRawSync(cueAtom);
  const scope = useMemo(() => ({ content, subject }), [content, subject]);
  return (
    <div className={styles.current}>
      <PreviewText
        content={{
          scope,
          cue,
          seconds: cue ? cue.start / 1000 : 0,
          font: lyricsFontStyle(display.fontFamily, display.fontWeight),
        }}
      />
    </div>
  );
}
