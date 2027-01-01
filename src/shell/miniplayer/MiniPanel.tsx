import { Button, Spinner } from '@fluentui/react-components';
import { ArrowClockwise16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useCallback, useEffect, useState } from 'react';
import { miniPageAtom } from '../../host/miniPlayerPrefs.ts';
import { miniWindowKey } from '../../host/miniWindow.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { markMiniLyricsShown } from '../../lyrics/currentLyricsShown.ts';
import { lyricsClockKey } from '../../lyrics/lyricsClock.ts';
import { lyricsDisplayKey } from '../../lyrics/lyricsDisplay.ts';
import { InstrumentalNote } from '../../lyrics/InstrumentalNote.tsx';
import { lyricsEmpty } from '../../lyrics/lyricsEmpty.ts';
import { lyricsMotionKey } from '../../lyrics/lyricsMotion.ts';
import { lyricsKey, type LyricsState } from '../../lyrics/lyricsService.ts';
import { LyricsPlainText } from '../../lyrics/LyricsPlainText.tsx';
import { LyricsPlayer } from '../../lyrics/LyricsPlayer.tsx';
import { playbackTrackStatusAtom } from '../../playback/playback.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { playbackCanSeekAtom, playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import { QueueList } from '../../playback/queue/QueueList.tsx';
import { QueueHistory } from '../../playback/queue/review/QueueHistory.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useMiniTint } from './MiniLight.tsx';
import styles from './MiniPanel.module.css';
import { MiniQueueMenu } from './MiniQueueMenu.tsx';

/** 指向当前页的艺人、专辑名，与「接下来」节头上的来源 */
const ALREADY_THERE = '[aria-current="page"], [data-queue-head="upnext"] button';

/** 列表的外观变量，清单见队列行与队列列表的样式。窗口矮，节头收矮；第一行的中线与右上角的窗口键对齐 */
const QUEUE_VARIABLES = {
  // 吸顶时与静止时同一个位置，节头里的字与缩略图离上沿 12，与左边相同
  '--queue-pad-top': 'var(--spacingVerticalSNudge)',
  '--queue-sticky-top': 'var(--spacingVerticalSNudge)',
  '--queue-pad-inline': 'var(--spacingHorizontalXS)',
  // 滚到底时最后一行露在换页键上面
  '--queue-pad-bottom': 'calc(var(--spacingVerticalXXXL) + var(--spacingVerticalM))',
  '--queue-up-head-h': '44px',
  '--queue-up-thumb': '32px',
} as const;

/** 播放器第一次走帧时才逐行测量。藏着备好时先让它走这么久，毫秒 */
const WARM_MS = 600;

/** 没有歌词时的一行说明，读取失败时带重试。开启联网、搜索与换来源在完整界面里 */
function NoLyrics({ state }: { readonly state: LyricsState }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const lyrics = useService(lyricsKey);
  const playback = useService(playbackKey);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const trackStatus = useAtomValueRawSync(playbackTrackStatusAtom);
  const { loading, message, canRetry, retry } = lyricsEmpty(state, { connected, trackStatus });
  return (
    <div className={styles.empty}>
      {loading ? (
        <Spinner size="tiny" label={t(message)} />
      ) : message === 'song.instrumental' ? (
        <InstrumentalNote size={24} />
      ) : (
        <span role="status">{t(message)}</span>
      )}
      {canRetry && (
        <Button
          className={controls.field}
          icon={<ArrowClockwise16Regular />}
          onClick={retry === 'playback' ? playback.retry : lyrics.refresh}
        >
          {t('lyrics.retry')}
        </Button>
      )}
    </div>
  );
}

/** 当前曲目的歌词，外观照迷你播放器自己的歌词设置。显示期间每一首都要歌词，本地没有的按歌词设置联网取 */
function MiniLyrics({ shown }: { readonly shown: boolean }) {
  const store = useStore();
  const lyrics = useService(lyricsKey);
  const state = useAtomValueRawSync(lyrics.state);
  const subject = useAtomValueRawSync(lyrics.subject);
  const offset = useAtomValueRawSync(lyrics.offset);
  const display = useAtomValueRawSync(useService(lyricsDisplayKey).displays.mini);
  const motion = useAtomValueRawSync(useService(lyricsMotionKey).views.mini.motion);
  const canSeek = useAtomValueRawSync(playbackCanSeekAtom);
  const { clock, seek } = useService(lyricsClockKey);
  const [warm, setWarm] = useState(false);
  const absent = state.status === 'missing' || state.status === 'failed';
  useEffect(() => {
    const timer = setTimeout(() => setWarm(true), WARM_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (shown) lyrics.requestPreview();
  }, [shown, lyrics, subject]);
  useEffect(
    () => (shown && !absent ? markMiniLyricsShown(store) : undefined),
    [shown, absent, store],
  );
  const onSeek = useCallback((key: string) => (seconds: number) => void seek(key, seconds), [seek]);
  if (state.status !== 'ready') return <NoLyrics state={state} />;
  const plain = (lines: readonly string[]) => (
    <LyricsPlainText
      lines={lines}
      fontSize={display.fontSize}
      fontFamily={display.fontFamily}
      fontWeight={display.fontWeight}
      align={display.align}
    />
  );
  if (state.content.kind === 'plain') return plain(state.content.lines);
  return (
    <LyricsPlayer
      key={state.key}
      lines={state.content.lines}
      fallback={plain(
        state.content.lines.map((line) => line.words.map((word) => word.word).join('')),
      )}
      motion={motion}
      clock={clock}
      active={shown || !warm}
      fontSize={display.fontSize}
      display={display}
      offset={offset}
      onSeek={canSeek ? onSeek(state.key) : undefined}
    />
  );
}

/**
 * 展开后上面多出来的部分：歌词、队列或播放历史。整块都给内容，换页的键悬停才出现（`MiniPageKeys`）
 *
 * 展开之前就可以挂上、藏着备好，这时 `shown` 为假：歌词不走帧、不联网取，列表不占「接下来」的读取窗口
 */
export function MiniPanel({ shown }: { readonly shown: boolean }) {
  const tint = useMiniTint();
  const page = useAtomValueRawSync(miniPageAtom);
  const mini = useService(miniWindowKey);
  return (
    <div
      className={styles.root}
      data-mini-part="side"
      data-shown={shown || undefined}
      inert={!shown}
    >
      <div key={page} className={styles.page} data-mini-page={page}>
        {page === 'lyrics' ? (
          <MiniLyrics shown={shown} />
        ) : (
          <div
            className={styles.scroller}
            style={tint}
            onClickCapture={(event) => {
              // 完整界面已经停在要去的那一页时，点击不引起换页，`MiniPlayer` 认不出，在这里回去
              if (event.target instanceof Element && event.target.closest(ALREADY_THERE))
                void mini.leave();
            }}
          >
            {page === 'queue' ? (
              <QueueList variables={QUEUE_VARIABLES} active={shown} menu={MiniQueueMenu} />
            ) : (
              <QueueHistory onBack={() => mini.setPage('queue')} menu={MiniQueueMenu} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
