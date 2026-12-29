import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { useService } from '../kit/useService.ts';
import { currentTrackAtom } from '../playback/playback.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import { playbackDurationAtom } from '../playback/playerAtoms.ts';
import { lyricsDisplayKey } from './lyricsDisplay.ts';
import { lyricsKey } from './lyricsService.ts';
import type { LyricsView } from './lyricsSettings.ts';
import { createLyricsTimeline } from './lyricsTimeline.ts';

/**
 * 正在播放的曲目的歌词时间轴，按 `view` 那个视图的显示设置整理。`timeline` 在没有带时间轴的歌词，或读到的歌词
 * 还不是这一首的时为 null；`absent` 是已经读完、确定没有带时间轴的歌词。只读已有的歌词，不发起取词；要取时由调用方调 `requestPreview`
 */
export function useLyricsTimeline(view: LyricsView) {
  const lyrics = useService(lyricsKey);
  const displayService = useService(lyricsDisplayKey);
  const state = useAtomValueRawSync(lyrics.state);
  const subject = useAtomValueRawSync(lyrics.subject);
  const offset = useAtomValueRawSync(lyrics.offset);
  const display = useAtomValueRawSync(displayService.displays[view]);
  const track = useAtomValueRawSync(currentTrackAtom);
  const duration = useAtomValueRawSync(playbackDurationAtom);
  const content =
    state.status === 'ready' && state.key === trackKeyOf(track) ? state.content : null;
  const timeline = useMemo(
    () =>
      content?.kind === 'synced'
        ? createLyricsTimeline(
            content.lines,
            display,
            duration > 0 ? (duration - offset) * 1000 : Infinity,
          )
        : null,
    [content, display, duration, offset],
  );
  const absent =
    state.status === 'missing' || state.status === 'failed' || content?.kind === 'plain';
  return { lyrics, content, subject, offset, display, timeline, absent };
}
