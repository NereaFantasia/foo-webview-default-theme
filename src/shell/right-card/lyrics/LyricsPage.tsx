import { Button, Spinner, Switch, mergeClasses } from '@fluentui/react-components';
import { useLyricsPrivacy } from '../../../lyrics/useLyricsPrivacy.ts';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import { ArrowClockwise16Regular, Globe20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { KeySpinner } from '../../../kit/KeySpinner.tsx';
import { useService } from '../../../kit/useService.ts';
import { useSuppressibleTip } from '../../../kit/useSuppressibleTip.ts';
import { LyricsPlayer } from '../../../lyrics/LyricsPlayer.tsx';
import { LyricsPrivacy } from '../../../lyrics/LyricsPrivacy.tsx';
import type { LyricsClockFace } from '../../../lyrics/lyricsDriver.ts';
import { InstrumentalNote } from '../../../lyrics/InstrumentalNote.tsx';
import { lyricsEmpty } from '../../../lyrics/lyricsEmpty.ts';
import { lyricsKey } from '../../../lyrics/lyricsService.ts';
import { lyricsPrefsKey } from '../../../lyrics/lyricsPrefs.ts';
import { lyricsMotionKey } from '../../../lyrics/lyricsMotion.ts';
import { lyricsDisplayKey } from '../../../lyrics/lyricsDisplay.ts';
import { lyricsCandidateId } from '../../../lyrics/lyricsSearchSession.ts';
import { lyricsSignalAtom } from '../../../lyrics/lyricsSignal.ts';
import { reducedMotionAtom } from '../../../motion/reducedMotion.ts';
import { CURVE, DURATION_MS, motionDuration } from '../../../motion/timing.ts';
import { colorSchemeAtom } from '../../../theme/colorScheme.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { useKeyTrayVarStyles } from '../../../theme/keyTray.ts';
import { NavKeyTray } from '../../../kit/NavKeyTray.tsx';
import { useRightCard } from '../rightCardContext.ts';
import { LyricsSearch } from './LyricsSearch.tsx';
import { LyricsDetailPage } from './LyricsDetailPage.tsx';
import { LyricsReading } from './LyricsReading.tsx';
import { LyricsSourceMark } from './LyricsSourceMark.tsx';
import { LyricsTools } from './LyricsTools.tsx';
import { LyricsPreviewContext } from './useLyricsPreview.ts';
import styles from './LyricsPage.module.css';

interface LyricsPageProps {
  readonly title: string;
  readonly trackKey: string;
  readonly artist: string;
  readonly clock: LyricsClockFace;
  readonly active: boolean;
  readonly connected: boolean;
  readonly trackStatus: 'pending' | 'ready' | 'failed';
  readonly canSeek: boolean;
  readonly saveNotice: ReactNode;
  readonly saveFailed: boolean;
  onOpenSettings(): void;
  onSeek(key: string, seconds: number): void;
  onRetryPlayback(): void;
}

export function LyricsPage(props: LyricsPageProps) {
  const { title, artist, active, connected, trackStatus, canSeek, clock, onSeek } = props;
  const t = useAtomValueRawSync(translateAtom);
  const privacy = useLyricsPrivacy();
  const controls = useViewControlStyles();
  const tray = useKeyTrayVarStyles()[useAtomValueRawSync(colorSchemeAtom)];
  const locale = useAtomValueRawSync(localeAtom).active;
  const service = useService(lyricsKey);
  const prefs = useService(lyricsPrefsKey);
  const motion = useService(lyricsMotionKey);
  const displayService = useService(lyricsDisplayKey);
  const state = useAtomValueRawSync(service.state);
  const subject = useAtomValueRawSync(service.subject);
  const offset = useAtomValueRawSync(service.offset);
  const online = useAtomValueRawSync(prefs.pref).enabled;
  const effects = useAtomValueRawSync(motion.motion);
  const display = useAtomValueRawSync(displayService.display);
  const { card } = useRightCard();
  const { place, entry } = useAtomValueRawSync(card.navigation);
  const searching = place.id === 'lyricsSearch';
  const subpage = place.id !== 'lyrics';
  const preview = useContext(LyricsPreviewContext);
  const controlsVisible = preview?.visible ?? true;
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const onlineInput = useRef<HTMLInputElement>(null);
  const ready = state.status === 'ready' ? state : null;
  const empty = lyricsEmpty(state, { connected, trackStatus });
  const invited = !online && !ready && empty.canSearchOnline;
  // 有歌词时页面上没有说明的位置，停在开关上才出；别处已经写在页面上，不再重复
  const privacyTip = useSuppressibleTip(online || invited || subpage);
  const privacyId = useId();
  const pin = preview?.pin;
  useLayoutEffect(() => {
    pin?.(subpage || !ready || props.saveFailed || menuOpen);
    return () => pin?.(false);
  }, [pin, subpage, ready, props.saveFailed, menuOpen]);
  useLayoutEffect(() => {
    const parent = root.current;
    const top = head.current;
    const bottom = footer.current;
    if (!parent || !top || !bottom) return;
    const measure = () => {
      parent.style.setProperty('--lyrics-head-height', `${top.getBoundingClientRect().height}px`);
      parent.style.setProperty(
        '--lyrics-footer-height',
        `${bottom.getBoundingClientRect().height}px`,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(top);
    observer.observe(bottom);
    return () => observer.disconnect();
  }, [subpage]);
  useLayoutEffect(() => {
    const animations = [
      body.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: motionDuration(DURATION_MS.faster, reduced),
        easing: CURVE.linear.timing,
      }),
    ];
    return () => animations.forEach((animation) => animation?.cancel());
  }, [ready?.content, reduced]);
  const { loading } = empty;
  const signal = useAtomValueRawSync(lyricsSignalAtom);
  const retry = empty.retry === 'playback' ? props.onRetryPlayback : service.refresh;
  const navigate = (id: 'lyricsSearch' | 'lyricsDetails' | 'lyricsTiming') =>
    card.history.navigate({ id, subject });
  // 提示挂在外层，悬停标签也出
  const onlineSwitch = (
    <Tooltip content={privacy} relationship="inaccessible" {...privacyTip}>
      <span>
        <Switch
          input={{ ref: onlineInput }}
          label={t('lyrics.online')}
          checked={online}
          disabled={!connected}
          aria-description={online ? undefined : privacy}
          onChange={(_, data) => void prefs.setEnabled(data.checked, locale)}
        />
      </span>
    </Tooltip>
  );
  if (subpage)
    return (
      <section ref={root} className={mergeClasses(styles.subpage, tray)} data-lyrics-panel>
        <div className={styles.body} key={entry.key}>
          {searching ? (
            <LyricsSearch
              title={title}
              artist={artist}
              enabled={active && online && connected}
              onlineControl={
                <>
                  {onlineSwitch}
                  {!online && <LyricsPrivacy />}
                </>
              }
              onUsed={() => card.history.navigate({ id: 'lyrics' })}
              onPreview={(candidate) =>
                card.history.navigate({
                  id: 'lyricsCandidate',
                  subject,
                  candidate: lyricsCandidateId(candidate),
                })
              }
            />
          ) : (
            <LyricsDetailPage clock={clock} active={active} canSeek={canSeek} onSeek={onSeek} />
          )}
        </div>
        {props.saveNotice}
      </section>
    );
  return (
    <section
      ref={root}
      className={mergeClasses(styles.root, tray)}
      aria-label={t('lyrics.region')}
      data-lyrics-panel
      data-lyrics-ready={!!ready || undefined}
      data-controls-visible={controlsVisible || undefined}
    >
      <div
        ref={head}
        className={styles.head}
        data-lyrics-preview-controls
        inert={!controlsVisible}
        aria-hidden={!controlsVisible || undefined}
      >
        <LyricsTools
          ready={!!ready}
          timed={ready?.content.kind === 'synced'}
          disabled={!connected || !props.trackKey}
          onSearch={() => navigate('lyricsSearch')}
          onDetails={() => navigate('lyricsDetails')}
          onTiming={() => navigate('lyricsTiming')}
          onSettings={props.onOpenSettings}
          onAutomatic={() => void service.restoreAutomatic()}
          onReload={service.refresh}
          onOpenChange={setMenuOpen}
        />
      </div>
      <div ref={body} className={styles.body} data-lyrics-status={state.status}>
        {ready ? (
          ready.content.kind === 'synced' ? (
            <>
              <div className={styles.animation} aria-hidden>
                <LyricsPlayer
                  key={ready.key}
                  lines={ready.content.lines}
                  fallback={
                    <LyricsReading content={ready.content} offset={offset} interactive={false} />
                  }
                  motion={effects}
                  clock={clock}
                  active={active}
                  fontSize={display.fontSize}
                  display={display}
                  offset={offset}
                  onSeek={canSeek ? (seconds) => onSeek(ready.key, seconds) : undefined}
                />
              </div>
              <div className={styles['screen-reader-text']}>
                {ready.content.lines.map((line, index) => (
                  <p key={index}>
                    {line.words.map((word) => word.word).join('')}
                    {display.showTranslation && line.translatedLyric && (
                      <span> {line.translatedLyric}</span>
                    )}
                    {display.showRomanization && line.romanLyric && <span> {line.romanLyric}</span>}
                  </p>
                ))}
              </div>
            </>
          ) : (
            <div className={styles.reading}>
              <LyricsReading content={ready.content} />
            </div>
          )
        ) : (
          <div className={styles.empty}>
            {loading ? (
              <Spinner size="small" label={t(empty.message)} />
            ) : empty.message === 'song.instrumental' ? (
              <InstrumentalNote size={32} />
            ) : (
              <p role="status">{t(empty.message)}</p>
            )}
            {empty.canRetry && (
              <Button
                className={controls.field}
                icon={<ArrowClockwise16Regular />}
                onClick={() => {
                  // 重试键随读取状态消失，焦点先交给整张卡
                  root.current?.closest<HTMLElement>('[data-right-card]')?.focus();
                  retry();
                }}
              >
                {t('lyrics.retry')}
              </Button>
            )}
            {invited && (
              <>
                <Button
                  appearance="primary"
                  icon={<Globe20Regular />}
                  aria-describedby={privacyId}
                  onClick={() => {
                    onlineInput.current?.focus();
                    void prefs.setEnabled(true, locale);
                  }}
                >
                  {t('lyrics.searchOnline')}
                </Button>
                <LyricsPrivacy id={privacyId} />
              </>
            )}
          </div>
        )}
      </div>
      <div
        ref={footer}
        className={styles.footer}
        data-lyrics-controls
        data-lyrics-preview-controls
        data-visible={controlsVisible || undefined}
        inert={!controlsVisible}
        aria-hidden={!controlsVisible || undefined}
      >
        <NavKeyTray>
          {ready ? (
            <LyricsSourceMark source={ready.source} />
          ) : (
            loading && (
              // 取歌词期间先占住标识的位置，旁边的开关不随它左右移动
              <span className={mergeClasses(styles.source, styles.waiting)} aria-hidden>
                {signal.kind === 'searching' && <KeySpinner />}
              </span>
            )
          )}
          {onlineSwitch}
        </NavKeyTray>
        {props.saveNotice}
      </div>
    </section>
  );
}
