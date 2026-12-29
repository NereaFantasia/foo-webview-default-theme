import { Portal } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { windowShellAtom } from '../host/windowShell.ts';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { translateAtom } from '../i18n/locale.ts';
import { choiceCodec, defineLocalPref } from '../kit/localPref.ts';
import { useWidthTier } from '../kit/useWidthTier.ts';
import { historyAtom } from '../nav/navHistory.ts';
import { sidebarViewAtom } from '../nav/sidebar/sidebarView.ts';
import { PageEntryContext } from '../nav/usePageSnapshot.ts';
import { playerBarStyleAtom, playerShellOf } from '../theme/playerBarStyle.ts';
import { VideoContext, type VideoBindings } from './videoContext.ts';
import { startVideoFullscreen, type VideoFullscreen } from './videoFullscreen.ts';
import {
  VideoControls,
  VIDEO_FITS,
  type VideoControlsProps,
  type VideoFit,
} from './VideoControls.tsx';
import { VideoToolbar } from './VideoToolbar.tsx';
import { toolbarEdge, toolbarPref, type ToolbarPlace } from './toolbarPlacement.ts';
import { NAV_ROW_TIERS, PLAIN_TIERS, VideoHeading, type HeadingTier } from './VideoHeading.tsx';
import { useVideoInfo } from './VideoInfo.tsx';
import { VideoTitle } from './VideoTitle.tsx';
import { VideoStage } from './VideoStage.tsx';
import { VideoTheme } from './VideoTheme.tsx';
import { VideoOsdContext, VideoOsdView, useVideoOsd } from './VideoOsd.tsx';
import { VideoMenu, type MenuPoint } from './VideoMenu.tsx';
import { useVideoChapters } from './VideoChapters.tsx';
import { useFramePreview } from './useFramePreview.ts';
import { useService } from '../kit/useService.ts';
import { musicClientKey } from '../playback/musicClient.ts';
import { useVideoTools } from './VideoTools.tsx';
import { useAvSync } from './VideoSync.tsx';
import { useVideoStatsToggle, VideoStatsOverlay } from './VideoStats.tsx';
import { positionClockKey } from '../playback/positionClock.ts';
import { usePublishSeekDecor } from '../playback/seek/seekDecor.ts';
import { capsuleInUse, usePublishCapsuleIdle } from '../playback/controls/capsuleIdle.ts';
import { useVideoGestures } from './useVideoGestures.ts';
import { useVideoIdle } from './useVideoIdle.ts';
import { isHintedKey, useVideoKeys } from './useVideoKeys.ts';
import type { VideoElementStatus } from './useVideoElement.ts';
import { SUBTITLE_NOTICES } from './subtitles/SubtitleMenu.tsx';
import styles from './VideoPage.module.css';

/** 主视图从窗口顶边开始时，导航行还放着 ⋯、窗口三键或播放栏，标题与操作键在各档宽度都换到下面一行 */
const STACKED_TIERS = [{ tier: 'stacked', min: 0 }] as const;

/** 画面填充方式；存储不可用时保留本次选择 */
const fitPref = defineLocalPref<VideoFit>({
  key: 'default-theme.video.fit.v1',
  fallback: 'contain',
  ...choiceCodec(VIDEO_FITS),
});

function Page({ bindings }: { readonly bindings: VideoBindings }) {
  const entry = useContext(PageEntryContext);
  const history = useAtomValueRawSync(historyAtom);
  const active = history.entry === entry;
  const state = useAtomValueRawSync(bindings.service.state);
  const playback = useAtomValueRawSync(bindings.playback);
  const t = useAtomValueRawSync(translateAtom);
  const windowFullscreen = useAtomValueRawSync(windowShellAtom).fullscreen;
  const view = useAtomValueRawSync(sidebarViewAtom);
  const shell = playerShellOf(
    useAtomValueRawSync(playerBarStyleAtom),
    view.tier === 'wide',
    view.singleRow,
  );
  const [measure, tier] = useWidthTier<HeadingTier, HTMLElement>(
    shell.fullHeight ? STACKED_TIERS : shell.navRow ? NAV_ROW_TIERS : PLAIN_TIERS,
  );
  const root = useRef<HTMLElement | null>(null);
  // 根节点既要给键盘与空闲判断用，也要量宽度给页头条分档
  const attach = useCallback(
    (element: HTMLElement | null) => {
      root.current = element;
      const stop = measure(element);
      return () => {
        if (typeof stop === 'function') stop();
        root.current = null;
      };
    },
    [measure],
  );
  const fullscreen = useRef<VideoFullscreen | null>(null);
  const alive = useRef(false);
  const [fit, setFit] = useState(() => fitPref.read());
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const [revealFailed, setRevealFailed] = useState(false);
  const [mediaStatus, setMediaStatus] = useState<VideoElementStatus>('loading');
  // 全窗口时整页搬进 Portal，跳出设成 inert 的应用根节点。页面始终渲染进同一个宿主节点，切换时只搬这个节点：
  // 同一文档里搬动的媒体元素留着已加载的数据，跟随器接着对时，不重新加载画面
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = styles.slot ?? '';
    return element;
  });
  const [inline, setInline] = useState<HTMLElement | null>(null);
  const [outsideSlot, setOutsideSlot] = useState<HTMLElement | null>(null);
  const outside = bindings.expanded && active;
  // 焦点随节点离开文档时不发 blur，键盘焦点带出的 Fluent 提示会一直开着。所以搬动前先让焦点正常离开，搬完交回页面
  useLayoutEffect(() => {
    const target = outside ? outsideSlot : inline;
    if (!target || host.parentNode === target) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && host.contains(focused)) focused.blur();
    target.append(host);
    if (active) root.current?.focus({ preventScroll: true });
  }, [host, inline, outside, outsideSlot, active]);
  const subtitleNotice = useAtomValueRawSync(bindings.subtitles.state).notice;
  const available =
    state.status === 'ready' && mediaStatus !== 'failed' && mediaStatus !== 'unsupported';
  const { visible, touch, pointer, key } = useVideoIdle(
    root,
    available && playback.playing && mediaStatus === 'ready',
    capsuleInUse,
  );
  // 全局胶囊盖在内嵌的画面上，与画面上的控件一起收起
  usePublishCapsuleIdle(active && !bindings.expanded && !visible);
  const osd = useVideoOsd();
  const findVideo = useCallback(() => root.current?.querySelector('video') ?? null, []);
  const music = useService(musicClientKey);
  // 短暂缓冲时中止取帧，已解码的缩略图留给恢复后的同一条流
  const apple = state.online?.platform === 'am';
  const hasPicture = mediaStatus === 'ready' || mediaStatus === 'buffering';
  const frames = useFramePreview(
    state,
    active && (!apple || hasPicture),
    findVideo,
    music.videoShots,
  );
  const pausePreview =
    apple && (state.candidate || mediaStatus !== 'ready' || playback.stalled || playback.resuming);
  const chapters = useVideoChapters(bindings, osd.show, pausePreview ? null : frames);
  usePublishSeekDecor(active, chapters.seek);
  const sync = useAvSync();
  const stats = useVideoStatsToggle();
  const positionClock = useService(positionClockKey);
  const surface = useRef<HTMLDivElement>(null);
  const info = useVideoInfo(state);
  const tools = useVideoTools({
    bindings,
    chapters,
    surface,
    notify: osd.show,
    onDialogClosed: () => root.current?.focus({ preventScroll: true }),
  });
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const chooseFit = (value: VideoFit) => {
    setFit(value);
    fitPref.write(value);
  };
  const [toolbarPlace, setToolbarPlace] = useState(() => toolbarPref.read());
  const placeToolbar = (place: ToolbarPlace, done: boolean) => {
    setToolbarPlace(place);
    if (done) toolbarPref.write(place);
  };
  let osdText = '';
  if (osd.message && 'volume' in osd.message)
    osdText = playback.muted ? t('video.osdMuted') : t('video.osdVolume', { n: playback.volume });
  else if (osd.message) osdText = t(osd.message.key, osd.message.params);
  const { expand } = bindings;
  useEffect(() => {
    if (!active) return;
    alive.current = true;
    const shell = startVideoFullscreen();
    fullscreen.current = shell;
    return () => {
      alive.current = false;
      fullscreen.current = null;
      shell.dispose();
      expand(false);
    };
  }, [active, expand]);
  useEffect(() => {
    if (active) root.current?.focus({ preventScroll: true });
  }, [active, bindings.expanded]);

  async function collapse(): Promise<void> {
    const shell = fullscreen.current;
    const ok = await shell?.leave();
    if (!alive.current || fullscreen.current !== shell) return;
    setFullscreenFailed(ok === false);
    if (ok !== false) expand(false);
  }
  function toggleWindow(): void {
    touch();
    if (bindings.expanded) void collapse();
    else if (available) expand(true);
  }
  async function reveal(): Promise<void> {
    touch();
    const ok = await bindings.reveal();
    if (alive.current) setRevealFailed(!ok);
  }
  async function toggleFullscreen(): Promise<void> {
    touch();
    const shell = fullscreen.current;
    const owned = shell?.owned;
    const ok = await shell?.toggle();
    if (!alive.current || fullscreen.current !== shell) return;
    setFullscreenFailed(!ok);
    if (ok) expand(Boolean(shell?.owned) || !owned);
  }
  useVideoKeys({
    active,
    available,
    root,
    bindings,
    playback,
    chapters,
    tools,
    touch,
    notify: osd.show,
    openMenu: () => {
      const rect = surface.current?.getBoundingClientRect();
      if (rect) setMenuAt({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    },
    collapse,
    toggleWindow,
    toggleFullscreen,
  });
  const gestures = useVideoGestures({
    enabled: available,
    toggle: () => {
      touch();
      bindings.toggle();
    },
    fullscreen: () => void toggleFullscreen(),
    stepVolume: (up) => {
      bindings.stepVolume(up);
      osd.show({ volume: true });
    },
    touch,
  });

  const title = playback.title || t('place.video');
  const controlProps: VideoControlsProps = {
    bindings,
    chapters,
    tools,
    sync,
    stats,
    available,
    fit,
    onFit: chooseFit,
    onExpand: toggleWindow,
    onFullscreen: () => void toggleFullscreen(),
  };
  // 换了一首就换一个标题键：开着的信息卡随之关上，不把上一首的卡留在原处
  const titleKey = (
    <VideoTitle
      key={info?.track.handle ?? ''}
      active={active}
      title={title}
      model={info}
      duration={playback.duration}
      onSeek={(seconds) => void bindings.service.seekFile(seconds)}
      onPlaySong={bindings.playSong}
      onPlaySeries={bindings.playSeries}
    />
  );
  // 内嵌时页头条属于外壳，跟整窗的深浅与背景走；只有画面区与它的控件固定深色
  // 全窗口盖住整个窗口，没有外壳可跟，标题条与窗口三键放进深色的画面区里随控件隐藏
  const content = (
    <VideoOsdContext value={osd.show}>
      <section
        ref={attach}
        tabIndex={-1}
        aria-label={t('place.video')}
        className={styles.page}
        data-expanded={bindings.expanded || undefined}
        data-fullscreen={(bindings.expanded && windowFullscreen) || undefined}
        onPointerMove={pointer}
        onPointerDown={pointer}
        onFocusCapture={touch}
        onKeyDown={(event) => key(!isHintedKey(event))}
      >
        {!bindings.expanded && (
          <VideoHeading
            title={titleKey}
            tier={tier}
            canReveal={!!playback.file}
            onBrowse={() => {
              touch();
              bindings.browse();
            }}
            onReveal={() => void reveal()}
          />
        )}
        <div className={styles.body}>
          <div className={styles.stage} data-controls={visible || undefined}>
            <div
              ref={surface}
              className={styles.surface}
              {...gestures}
              onContextMenu={(event) => {
                event.preventDefault();
                touch();
                setMenuAt({ x: event.clientX, y: event.clientY });
              }}
            >
              <VideoStage
                bindings={bindings}
                active={active}
                fit={fit}
                dark={bindings.expanded}
                raised={visible}
                toolbarEdge={toolbarEdge(toolbarPlace)}
                syncMs={sync.ms}
                onStatus={setMediaStatus}
              />
            </div>
            {stats.shown && available && (
              <VideoTheme>
                <VideoStatsOverlay
                  findVideo={findVideo}
                  clock={positionClock}
                  offset={state.timelineOffset + sync.ms / 1000}
                  track={state.track}
                  belowTitle={bindings.expanded}
                  onClose={() => stats.set(false)}
                />
              </VideoTheme>
            )}
            {bindings.expanded && (
              <VideoTheme>
                <div className={styles.overlay} inert={!visible}>
                  <span className={styles.overlayTitle}>{titleKey}</span>
                  {bindings.captions}
                </div>
              </VideoTheme>
            )}
            <VideoTheme>
              <div className={styles.controls} inert={!visible}>
                {fullscreenFailed && (
                  <div className={styles.toast} role="status">
                    {t('video.fullscreenFailed')}
                  </div>
                )}
                {revealFailed && (
                  <div className={styles.toast} role="status">
                    {t('video.revealFailed')}
                  </div>
                )}
                {subtitleNotice && (
                  <div className={styles.toast} role="status">
                    {t(SUBTITLE_NOTICES[subtitleNotice])}
                  </div>
                )}
                {bindings.expanded && <VideoControls {...controlProps} />}
              </div>
              {!bindings.expanded && (
                <div className={styles.toolbar} inert={!visible}>
                  <VideoToolbar
                    {...controlProps}
                    place={toolbarPlace}
                    onPlace={placeToolbar}
                    hidden={!visible}
                  />
                </div>
              )}
            </VideoTheme>
            <VideoTheme>
              <VideoOsdView text={osdText} shown={osd.shown} belowTitle={bindings.expanded} />
            </VideoTheme>
            <VideoMenu
              at={menuAt}
              onClose={() => {
                setMenuAt(null);
                root.current?.focus({ preventScroll: true });
              }}
              bindings={bindings}
              chapters={chapters}
              tools={tools}
              sync={sync}
              stats={stats}
              available={available}
              fit={fit}
              onFit={chooseFit}
              onToggleWindow={toggleWindow}
              onFullscreen={() => void toggleFullscreen()}
            />
            {tools.dialog}
          </div>
        </div>
      </section>
    </VideoOsdContext>
  );
  return (
    <>
      <div ref={setInline} className={styles.slot} />
      {outside && (
        <Portal>
          <div ref={setOutsideSlot} className={styles.slot} />
        </Portal>
      )}
      {createPortal(content, host)}
    </>
  );
}

export function VideoPage() {
  const bindings = useContext(VideoContext);
  return bindings ? <Page bindings={bindings} /> : null;
}
