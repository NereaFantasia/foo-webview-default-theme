import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useMemo, useState, type CSSProperties } from 'react';
import { miniOnlyAtom } from '../../../host/miniWindow.ts';
import { translateAtom } from '../../../i18n/locale.ts';
import { useService } from '../../../kit/useService.ts';
import { focusCuesOf, type FocusCue } from '../../../lyrics/focus/focusCues.ts';
import { FocusLyrics } from '../../../lyrics/focus/FocusLyrics.tsx';
import { lyricsClockKey } from '../../../lyrics/lyricsClock.ts';
import { lyricsDisplayKey, lyricsFontStyle } from '../../../lyrics/lyricsDisplay.ts';
import { lyricsKey } from '../../../lyrics/lyricsService.ts';
import { prepareLyricsLines } from '../../../lyrics/lyricsTiming.ts';
import { reducedMotionAtom } from '../../../motion/reducedMotion.ts';
import { displayTitle } from '../../../playback/now-playing/nowPlaying.ts';
import { currentTrackAtom } from '../../../playback/playback.ts';
import { liveTransitionAtom } from '../../../playback/song-transition/transitionCue.ts';
import { CoverflowBar } from '../../coverflow/CoverflowBar.tsx';
import { LyricsMenu, ScaleRow } from '../../lyrics-column/LyricsMenu.tsx';
import { LyricsToolsKey } from '../../lyrics-column/LyricsToolsKey.tsx';
import { useEntryReached } from '../../scene/entryStage.ts';
import { mergeOptions, withStoredOption, type StoredOptions } from '../../scene/presetOptions.ts';
import type { PresetTemplateProps } from '../../scene/presetTemplate.ts';
import { useSceneFrame } from '../../scene/sceneContext.ts';
import { presetOptionsPref } from '../../scene/scenePrefs.ts';
import { SurfaceFrame } from '../../scene/SurfaceFrame.tsx';
import { FOCUS_SCHEMA } from './focusOptions.ts';
import styles from './FocusPreset.module.css';

const NO_CUES: readonly FocusCue[] = [];

/** 要显示的各句：取词途中为空；没有逐句歌词时只有一句，是曲名与艺人，一直显示 */
function useCues(translationAtFoot: boolean): readonly FocusCue[] {
  const state = useAtomValueRawSync(useService(lyricsKey).state);
  const display = useAtomValueRawSync(useService(lyricsDisplayKey).immersiveDisplay);
  const track = useAtomValueRawSync(currentTrackAtom);
  const synced =
    state.status === 'ready' && state.content.kind === 'synced' ? state.content.lines : null;
  const settled = ['ready', 'missing', 'failed'].includes(state.status);
  const lines = useMemo(() => {
    const prepared = synced && prepareLyricsLines(synced);
    return prepared && focusCuesOf(prepared, display, translationAtFoot);
  }, [synced, display, translationAtFoot]);
  // 只依赖文字：播放中曲目的其他信息更新时，不重建正在显示的一句
  const title = settled && track ? displayTitle(track).trim() : '';
  const artist = track?.artist.trim() ?? '';
  const fallback = useMemo(
    () =>
      title
        ? [
            {
              text: title,
              words: [],
              backing: null,
              subs: artist ? [artist] : [],
              foot: '',
              quiet: false,
              start: 0,
              end: Infinity,
            },
          ]
        : NO_CUES,
    [title, artist],
  );
  return lines ?? fallback;
}

/** 歌词面板里的字号，与编辑面板首层的「字号」是同一项 */
function SizeRow({
  value,
  stored = {},
}: {
  readonly value: number;
  readonly stored?: StoredOptions | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  return (
    <ScaleRow
      label={t('immersive.focus.size')}
      value={value}
      range={FOCUS_SCHEMA.size}
      onChange={(size) =>
        presetOptionsPref.set(store, {
          ...store.get(presetOptionsPref.atom),
          focus: withStoredOption(FOCUS_SCHEMA, stored, 'size', size),
        })
      }
    />
  );
}

/**
 * 聚焦歌词的模板：背景之上只有居中的一句大号歌词，没有封面与侧栏。
 * 播放控件是底部与 Coverflow 共用的播放栏，指针与键盘静止后随控制层一起隐藏。
 * 栏里的歌词工具键打开与 Coverflow 相同的歌词面板，其中的字号调这个版式自己的一项，没有对齐
 */
export function FocusPreset({ stored }: PresetTemplateProps) {
  const t = useAtomValueRawSync(translateAtom);
  const frame = useSceneFrame();
  const lyrics = useService(lyricsKey);
  const { clock } = useService(lyricsClockKey);
  const status = useAtomValueRawSync(lyrics.state).status;
  const offset = useAtomValueRawSync(lyrics.offset);
  const display = useAtomValueRawSync(useService(lyricsDisplayKey).immersiveDisplay);
  const font = lyricsFontStyle(display.fontFamily, display.fontWeight);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const miniOnly = useAtomValueRawSync(miniOnlyAtom);
  // 歌词晚于外壳放行，建立文字与动画不与进场动画挤在一起
  const released = useEntryReached('lyrics');
  const [menuOpen, setMenuOpen] = useState(false);
  const lit = useAtomValueRawSync(liveTransitionAtom) !== null;
  const options = useMemo(() => mergeOptions(FOCUS_SCHEMA, stored), [stored]);
  const cues = useCues(options.translation === 'bottom');
  const style: CSSProperties & Record<`--${string}`, string> = {
    '--focus-dim': `${options.dim}%`,
  };
  return (
    <SurfaceFrame className={styles.focus} style={style} data-preset="focus">
      <div
        className={styles.lyrics}
        role="region"
        aria-label={t('lyrics.region')}
        data-scene-element="focus-lyrics"
        data-lyrics-status={status}
        data-menu={menuOpen || undefined}
        data-lit={lit || undefined}
      >
        <FocusLyrics
          clock={clock}
          active={frame.visible && released && !miniOnly}
          cues={cues}
          motion={options.motion}
          reduced={reduced}
          scale={options.size / 100}
          offset={offset}
          fontFamily={font.fontFamily}
          fontWeight={font.fontWeight ?? null}
          unsung={1 - options.unsungFade / 100}
          translationSize={options.translationSize / 100}
          speed={options.speed / 100}
          interlude={options.interlude}
          advance={display.optimize.tryAdvanceStartTime}
        />
        <div className={styles.screenReaderText}>
          {cues.map(({ text, backing, subs, foot }, index) => (
            <p key={index}>{[text, backing?.text, ...subs, foot].filter(Boolean).join(' ')}</p>
          ))}
        </div>
      </div>
      <CoverflowBar
        glides={false}
        toolKey={
          <LyricsMenu
            active={frame.visible && !miniOnly}
            sizing={<SizeRow value={options.size} stored={stored} />}
            open={menuOpen}
            onOpenChange={setMenuOpen}
          >
            <LyricsToolsKey open={menuOpen} />
          </LyricsMenu>
        }
      />
    </SurfaceFrame>
  );
}
