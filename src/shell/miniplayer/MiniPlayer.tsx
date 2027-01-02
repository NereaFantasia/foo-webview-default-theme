import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  Live16Regular,
  Live24Regular,
  MoreHorizontal20Regular,
  MusicNote224Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatedCoverImage } from '../../covers/AnimatedCoverImage.tsx';
import { CoverImage } from '../../covers/CoverImage.tsx';
import { CoverTheme } from '../../covers/CoverTheme.tsx';
import {
  chooseMiniPlayerOptions,
  miniPageAtom,
  miniPlayerOptionsAtom,
} from '../../host/miniPlayerPrefs.ts';
import { miniWindowAtom, miniWindowKey } from '../../host/miniWindow.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { TruncatedText } from '../../kit/TruncatedText.tsx';
import { useService } from '../../kit/useService.ts';
import { miniTransition, type MiniMotion } from '../../motion/miniTransition.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import { PLAYER_KEY_ATTR, SEEK_FOCUS } from '../../playback/controls/playerFocus.ts';
import { historyAtom, historyKey, mainHistoryAtom } from '../../nav/navHistory.ts';
import { displayTitle } from '../../playback/now-playing/nowPlaying.ts';
import { nowPlayingMenuKey } from '../../playback/now-playing/nowPlayingMenu.ts';
import { useTextSwap } from '../../playback/now-playing/useTextSwap.ts';
import { outputDevicesAtom, outputDevicesKey } from '../../playback/outputDevices.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { SeekBar } from '../../playback/seek/SeekBar.tsx';
import { backgroundCoverAtom } from '../../theme/background/windowBackground.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { FLAT_KEY_STATES, useKeyTrayVarStyles } from '../../theme/keyTray.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { NowPlayingFavorite } from '../../playback/now-playing/NowPlayingFavorite.tsx';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { TrackMetadata } from '../../track/TrackMetadata.tsx';
import { lyricsDisplayKey } from '../../lyrics/lyricsDisplay.ts';
import { SeekLyricsPopover } from '../../lyrics/SeekLyrics.tsx';
import { MiniCaptions, MiniPageKeys } from './MiniCaptions.tsx';
import { MiniLight } from './MiniLight.tsx';
import { MiniPanel } from './MiniPanel.tsx';
import { openMiniMenu } from './miniMenu.ts';
import styles from './MiniPlayer.module.css';
import { MiniVolume } from './MiniVolume.tsx';
import { useMiniForm } from './useMiniForm.ts';
import { useAfterLeaving, useMiniTrackEntries } from './useMiniTrackEntries.ts';

/** 按在这些元素上是在操作它们，不拖窗口 */
const INTERACTIVE = 'button, input, a, [role="slider"], [data-toggle], [data-mini-page]';
/** 菜单离更多键的距离，CSS 像素 */
const MENU_GAP = 4;
/** 点更多键收起菜单时，宿主先因窗口换了焦点收起菜单，点击才到页面。这段时间内的点击不再打开，毫秒 */
const REOPEN_GUARD_MS = 200;

// 键 28 见方，封面态 36 见方、图标放大
const useStyles = makeStyles({
  keys: {
    '& .fui-Button': {
      minWidth: '28px',
      width: '28px',
      height: '28px',
      padding: '0',
      borderRadius: tokens.borderRadiusCircular,
      '@media (forced-colors: none)': FLAT_KEY_STATES,
    },
    [`& [${PLAYER_KEY_ATTR}="previous"]`]: { '--key-glyph': tokens.colorNeutralForeground2 },
    [`& [${PLAYER_KEY_ATTR}="play"]`]: { '--key-glyph': tokens.colorNeutralForeground2 },
    [`& [${PLAYER_KEY_ATTR}="next"]`]: { '--key-glyph': tokens.colorNeutralForeground2 },
  },
  large: {
    '& .fui-Button': { minWidth: '36px', width: '36px', height: '36px' },
    '& [role="group"] .fui-Button__icon': { scale: '1.2' },
  },
});

/** 进出迷你播放器时播底或其余内容的那一段，返回撤掉动画的函数 */
function play(
  root: HTMLElement | null,
  role: keyof Omit<MiniMotion, 'window'>,
  to: 'in' | 'out' | null,
  reduced: boolean,
  overImmersive: boolean,
): (() => void) | undefined {
  if (!to) return undefined;
  const { keyframes, options } = miniTransition(to === 'in', reduced, overImmersive)[role];
  const parts = root ? [...root.querySelectorAll<HTMLElement>('[data-mini-part]')] : [];
  const animations = parts
    .filter((part) => (part.dataset['miniFill'] !== undefined) === (role === 'fill'))
    .map((part) => part.animate(keyframes, options));
  return () => animations.forEach((animation) => animation.cancel());
}

/**
 * 迷你播放器：主窗口缩小后整窗换成它，四种形态。紧凑态封面在左，右边依次是曲名与署名、控制、进度；`panel` 是展开，
 * 下面与紧凑态相同，上面是歌词或队列；`framed` 封面在上，这三行在下；`bleed` 封面铺满窗口，三行在指针移上来或
 * 键盘焦点进来时叠在封面下部
 *
 * 背景是从底边升起的光（`MiniLight`），上半是纯黑或纯白，文字落在那里。按在空白处、封面或文字上拖动窗口，
 * 右键与更多键打开同一份菜单（`miniMenu.ts`）
 *
 * 进出时与完整界面叠着过渡（`miniTransition.ts`），途中窗口比迷你播放器大，内容按自己的尺寸贴着左上角，
 * 只有底铺满窗口。换形态时内容怎样跟着窗口走见 `useMiniForm`
 */
export function MiniPlayer() {
  const t = useAtomValueRawSync(translateAtom);
  const { busy, phase, canvas } = useAtomValueRawSync(miniWindowAtom);
  const mini = useService(miniWindowKey);
  const playback = useService(playbackKey);
  const nowPlaying = useService(nowPlayingMenuKey);
  const devices = useService(outputDevicesKey);
  const lyricsDisplay = useService(lyricsDisplayKey);
  const history = useService(historyKey);
  const store = useStore();
  const live = useAtomValueRawSync(currentTrackAtom);
  const { selectFailed } = useAtomValueRawSync(outputDevicesAtom);
  const { marquee, rating } = useAtomValueRawSync(playerBarDisplayAtom);
  const cover = useAtomValueRawSync(backgroundCoverAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const [failedCover, setFailedCover] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuClosedAt = useRef(Number.NEGATIVE_INFINITY);
  const closingMenu = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const { form, pinned } = useMiniForm(root);
  // 歌词与列表的创建要占住主线程几百毫秒，放在展开时做会卡住窗口的缩放，所以指针一移上来就先挂上、藏着
  const [prepared, setPrepared] = useState(false);
  const meta = useRef<HTMLDivElement>(null);
  const track = useTextSwap(live, [meta], true);
  const afterLeaving = useAfterLeaving();
  const trackEntries = useMiniTrackEntries(live ? [live] : [], true);
  const vars = useKeyTrayVarStyles();
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const settled = phase === 'mini';
  const content = settled ? null : phase === 'entering' ? 'in' : 'out';
  const immersive = useAtomValueRawSync(mainHistoryAtom).place.id === 'nowPlaying';
  // 离开时完整界面在底下排好之前，底不能先淡掉。沉浸视图没有卸下，不用等
  const fill = content === 'out' && !canvas && !immersive ? null : content;
  useLayoutEffect(
    () => play(root.current, 'content', content, reduced, immersive),
    [content, reduced, immersive],
  );
  useLayoutEffect(
    () => play(root.current, 'fill', fill, reduced, immersive),
    [fill, reduced, immersive],
  );
  useEffect(() => {
    if (settled) root.current?.focus({ preventScroll: true });
  }, [settled]);
  // 在队列里点了艺人或专辑：完整界面已经换到那一页，回去才看得见。后台引起的换页不算
  const { entry } = useAtomValueRawSync(historyAtom);
  const opened = useRef(entry);
  useEffect(() => {
    if (entry === opened.current) return;
    opened.current = entry;
    if (document.hasFocus()) void mini.leave();
  }, [entry, mini]);

  const url = live && cover.url !== failedCover ? cover.url : '';
  const isStream = (value: typeof live) => value !== null && !(value.duration > 0);
  const subtitle = track
    ? [track.artist, track.album].filter(Boolean).join(' - ') ||
      (isStream(track) ? t('mini.radio') : '')
    : '';
  const openMenu = (x: number, y: number, above?: number) => {
    if (menuOpen) return;
    setMenuOpen(true);
    const page = form === 'panel' ? store.get(miniPageAtom) : null;
    const { glow } = store.get(miniPlayerOptionsAtom);
    void openMiniMenu(
      store,
      {
        playback,
        nowPlaying,
        devices,
        track: trackEntries(),
        page,
        openPage: (next) => {
          mini.setPage(next);
          void mini.setForm('panel');
        },
        lyrics:
          page === 'lyrics'
            ? {
                display: store.get(lyricsDisplay.displays.mini),
                update: (patch) => void lyricsDisplay.update(patch, 'mini'),
              }
            : null,
        glow:
          form === 'bleed'
            ? null
            : { on: glow, toggle: () => chooseMiniPlayerOptions(store, { glow: !glow }) },
        openSettings: (subject) =>
          afterLeaving(() => history.navigate({ id: 'settings', subject }))(),
      },
      { x, y, above },
      () => {
        menuClosedAt.current = performance.now();
        setMenuOpen(false);
      },
    );
  };
  const openMenuAt = (key: HTMLElement) => {
    const box = key.getBoundingClientRect();
    openMenu(box.left, box.bottom + MENU_GAP, box.top - MENU_GAP);
  };
  const Placeholder = isStream(live) ? Live24Regular : MusicNote224Regular;
  return (
    <CoverTheme url={url}>
      <div
        ref={root}
        className={mergeClasses(styles.root, vars[scheme])}
        tabIndex={-1}
        data-mini-player={form}
        data-moving={!settled || undefined}
        data-pinned={!settled || pinned || undefined}
        data-scheme={scheme}
        data-menu={menuOpen || undefined}
        aria-label={t('player.miniPlayer')}
        aria-busy={busy}
        onPointerEnter={() => setPrepared(true)}
        onPointerDown={(event) => {
          const target = event.target;
          if (event.button !== 0 || !(target instanceof Element) || target.closest(INTERACTIVE))
            return;
          // 弹出的菜单挂在页面顶层，它的事件沿组件树也会传到这里
          if (!event.currentTarget.contains(target)) return;
          mini.drag();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          openMenu(event.clientX, event.clientY);
        }}
      >
        <MiniLight form={form} moving={!settled} />
        <MiniCaptions form={form} />
        <div className={styles.frame}>
          {(prepared || form === 'panel') && <MiniPanel shown={form === 'panel'} />}
          {form === 'panel' && <MiniPageKeys />}
          <div
            className={styles.cover}
            data-mini-cover
            data-mini-part="cover"
            data-mini-fill={form === 'bleed' ? true : undefined}
          >
            {url ? (
              <CoverImage
                fade
                src={url}
                alt=""
                draggable={false}
                onError={() => setFailedCover(url)}
              />
            ) : (
              <Placeholder aria-hidden />
            )}
            <AnimatedCoverImage layout="tile" fit="cover" />
          </div>
          {form === 'bleed' && <div className={styles.scrim} data-mini-part="scrim" aria-hidden />}
          <div className={styles.panel} data-mini-part="panel">
            <div ref={meta} className={styles.meta} data-mini-meta>
              <div className={styles.heading}>
                <TruncatedText
                  scroll={marquee}
                  pauseOnHover
                  tabIndex={0}
                  data-primary
                  className={styles.title}
                  text={track ? displayTitle(track) : t('player.idle')}
                />
              </div>
              <div className={styles.byline}>
                <div className={styles.credits}>
                  {subtitle && (
                    <TruncatedText
                      scroll={marquee}
                      pauseOnHover
                      tabIndex={0}
                      className={styles.names}
                      text={subtitle}
                    >
                      {track && (track.artist || track.album) ? (
                        <TrackMetadata artist={track.artist} album={track.album} />
                      ) : (
                        subtitle
                      )}
                    </TruncatedText>
                  )}
                </div>
                <div className={styles.mark} data-mini-mark>
                  {rating && <NowPlayingRating size="compact" track={track} />}
                  <NowPlayingFavorite path={track?.path} />
                </div>
              </div>
            </div>
            <div
              className={mergeClasses(
                styles.controls,
                classes.keys,
                (form === 'framed' || form === 'bleed') && classes.large,
              )}
            >
              <MiniVolume />
              <PlaybackControls />
              <Tooltip content={t('common.more')} relationship="label">
                <Button
                  appearance="subtle"
                  className={viewControls.icon}
                  icon={<MoreHorizontal20Regular />}
                  disabled={busy}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onPointerDown={() => {
                    closingMenu.current =
                      menuOpen || performance.now() - menuClosedAt.current < REOPEN_GUARD_MS;
                  }}
                  onClick={(event) => {
                    if (!closingMenu.current) openMenuAt(event.currentTarget);
                    closingMenu.current = false;
                  }}
                />
              </Tooltip>
            </div>
            {isStream(live) ? (
              <div className={styles.live}>
                <Live16Regular aria-hidden />
                {t('mini.live')}
              </div>
            ) : (
              <SeekBar
                interactive
                thickness={5}
                thumb
                clock
                clockEdge="sides"
                {...SEEK_FOCUS}
                className={styles.seek}
                preview={(target) => <SeekLyricsPopover target={target} view="mini" />}
              />
            )}
          </div>
        </div>
        {selectFailed && (
          <div className={styles.notice}>
            <PageNotice intent="error" onDismiss={devices.dismissFailure}>
              {t('player.deviceSwitchFailed')}
            </PageNotice>
          </div>
        )}
      </div>
    </CoverTheme>
  );
}
