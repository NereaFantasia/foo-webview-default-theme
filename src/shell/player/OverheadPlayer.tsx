import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useHoverPanel } from '../../kit/useHoverPanel.ts';
import { useService } from '../../kit/useService.ts';
import type { WidthTier } from '../../kit/useWidthTier.ts';
import { DesktopLyricsKey } from '../../lyrics/desktop/DesktopLyricsKey.tsx';
import { CurrentLyrics } from '../../lyrics/CurrentLyrics.tsx';
import { SeekLyricsTakeover, TAKEOVER_OPEN_MS } from '../../lyrics/SeekLyrics.tsx';
import { mainHistoryAtom } from '../../nav/navHistory.ts';
import { useLightDismiss } from '../../nav/useLightDismiss.ts';
import { VideoEntryContext } from '../../nav/videoEntry.ts';
import { PlaybackControls } from '../../playback/controls/PlaybackControls.tsx';
import {
  handOffPlayerFocus,
  MORE_SURFACE_ATTRIBUTES,
  PLAYER_KEY_ATTR,
  PLAYER_MENU_SCOPE,
  QUALITY_FOCUS,
  SEEK_FOCUS,
  VOLUME_SLIDER_FOCUS,
} from '../../playback/controls/playerFocus.ts';
import { NowPlayingTitle } from '../../playback/now-playing/NowPlayingTitle.tsx';
import { NowPlayingFavorite } from '../../playback/now-playing/NowPlayingFavorite.tsx';
import { NowPlayingMenu } from '../../playback/now-playing/NowPlayingMenu.tsx';
import { nowPlayingAtom } from '../../playback/now-playing/nowPlaying.ts';
import { QualityButton } from '../../playback/now-playing/QualityButton.tsx';
import { useNowPlayingMenu } from '../../playback/now-playing/useNowPlayingMenu.ts';
import { useTextSwap } from '../../playback/now-playing/useTextSwap.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { SeekBar, type SeekBarProps } from '../../playback/seek/SeekBar.tsx';
import { seekDecorAtom } from '../../playback/seek/seekDecor.ts';
import { clockText } from '../../playback/seekDraft.ts';
import { CapsuleVolume } from '../../playback/volume/CapsuleVolume.tsx';
import { OutputDeviceButton } from '../../playback/volume/OutputDeviceButton.tsx';
import { useVolumeControl } from '../../playback/volume/useVolumeControl.ts';
import { VolumeSlider } from '../../playback/volume/VolumeSlider.tsx';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { FLAT_KEY_STATES, TRAY_SURFACE } from '../../theme/keyTray.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import {
  capsuleBlurAtom,
  choosePlayerLyrics,
  playerExpandAtom,
  playerLyricsAtom,
  progressStyleAtom,
} from '../../theme/playerBarStyle.ts';
import { roleVar } from '../../theme/roles.ts';
import { useOverheadTint } from '../../theme/usePlayerTint.ts';
import { FormatBadge } from '../../track/FormatBadge.tsx';
import { NowPlayingRating } from '../../track/NowPlayingRating.tsx';
import { TrackByline } from '../../track/TrackByline.tsx';
import { divider, type TrackMenuItem } from '../../track/trackMenuEntries.ts';
import { rightCardKey } from '../right-card/rightCardServices.ts';
import { shownPageOf } from '../right-card/rightCard.ts';
import { BeatLight } from '../../playback/beat-light/BeatLight.tsx';
import { CoverPopout } from './CoverPopout.tsx';
import { NowPlayingEntry } from './now-playing/NowPlayingEntry.tsx';
import { OverheadNext } from './OverheadNext.tsx';
import { startMorph, type Morph } from './overheadMorph.ts';
import { catchLyrics, overheadSprings, pressBar, throwLyrics } from './overheadSprings.ts';
import styles from './OverheadPlayer.module.css';
import { ImmersiveKey, MiniKey } from './PlayerToolKeys.tsx';

/**
 * 播放栏所在的导航行按宽度分档，CSS 像素，取去掉左右内边距的宽度；两侧的键与间隔共占 343，余下的归播放栏
 *
 * 变窄时依次收起格式标记、音质徽章与收藏键（`full`），视频键（`tools`），乱序与循环键（`order`），艺人与音量键
 * （`basic`），最后只剩控制键、封面、曲名与 ⋯（`title`）。卡片的音量滑条、迷你播放器与沉浸键到 `tools` 为止。
 * `none` 放不下，由主窗换成底部的胶囊
 */
const TIERS = ['full', 'tools', 'order', 'basic', 'title', 'none'] as const;
export type OverheadTier = (typeof TIERS)[number];
export const OVERHEAD_TIERS: readonly [WidthTier<OverheadTier>, ...WidthTier<OverheadTier>[]] = [
  { tier: 'full', min: 1093 },
  { tier: 'tools', min: 931 },
  { tier: 'order', min: 831 },
  { tier: 'basic', min: 743 },
  { tier: 'title', min: 643 },
  { tier: 'none', min: 0 },
];

/** 封面在长条与卡片里的边长，CSS 像素 */
const STRIP_COVER = 26;
const CARD_COVER = 84;
/** 指针停多久展开、离开多久收起，毫秒 */
const OPEN_MS = 200;
const CLOSE_MS = 300;

const TRIGGER_ATTR = 'data-now-playing-trigger';
const TRIGGER = `[${TRIGGER_ATTR}]`;
/** 封面正放大在长条下方 */
const COVER_OUT = '[data-cover-popout-source][data-out]';
/** 音量键与音量滑条，以及自己接滚轮的范围 */
const VOLUME = `[${PLAYER_KEY_ATTR}="volume"], [${PLAYER_KEY_ATTR}="volume-slider"]`;
const VOLUME_AREA = `${VOLUME}, [data-variant="bar"]`;
const inTrigger = (target: EventTarget | null) =>
  target instanceof Element && target.closest(TRIGGER) !== null;

// 长条里的键来自各处，尺寸不一：工具键统一成 32 × 30、悬停底是胶囊形，播放控制收到 28 见方，与封面、曲名分成两组。
// 卡片里工具键 36 见方，播放控制再大一圈
const useStyles = makeStyles({
  // 长条与展开后的卡片都用两侧胶囊键的那一套底、描边与投影
  surface: {
    '@media (forced-colors: none)': { ...TRAY_SURFACE, backgroundColor: 'var(--bar-fill)' },
  },
  keys: {
    '& .fui-Button': {
      minWidth: '32px',
      width: '32px',
      height: '30px',
      padding: '0',
      borderRadius: tokens.borderRadiusCircular,
      '@media (forced-colors: none)': FLAT_KEY_STATES,
    },
    [`& [${PLAYER_KEY_ATTR}="previous"]`]: { '--key-glyph': tokens.colorNeutralForeground2 },
    [`& [${PLAYER_KEY_ATTR}="play"]`]: { '--key-glyph': tokens.colorNeutralForeground2 },
    [`& [${PLAYER_KEY_ATTR}="next"]`]: { '--key-glyph': tokens.colorNeutralForeground2 },
  },
  stripControls: { '& .fui-Button': { minWidth: '28px', width: '28px', height: '28px' } },
  cardKeys: { '& .fui-Button': { height: '36px' } },
  cardKeysWide: { '& .fui-Button': { minWidth: '36px', width: '36px', height: '36px' } },
  hero: {
    '& .fui-Button__icon': { scale: '1.2' },
    '& [role="group"]': { columnGap: tokens.spacingHorizontalXXS },
  },
  heroWide: {
    '& .fui-Button': { minWidth: '40px', width: '40px', height: '40px' },
    '& .fui-Button__icon': { scale: '1.3' },
    '& [role="group"]': { columnGap: tokens.spacingHorizontalXS },
  },
  key: { color: roleVar('text-secondary') },
});

/** 展开后的进度条。悬停时歌词预览占用上面曲目信息那一块 */
function CardSeek() {
  const progress = useAtomValueRawSync(progressStyleAtom);
  const decor = useAtomValueRawSync(seekDecorAtom);
  const [upper, setUpper] = useState<HTMLDivElement | null>(null);
  const preview: NonNullable<SeekBarProps['preview']> = (target) => (
    <SeekLyricsTakeover target={target} host={upper} />
  );
  return (
    <>
      <div ref={setUpper} className={styles.upper} />
      <SeekBar
        interactive
        className={styles.seek}
        thickness={progress === 'bar' ? 6 : 4}
        thumb={progress !== 'bar'}
        clock
        clockEdge="sides"
        {...SEEK_FOCUS}
        {...(decor ?? { preview, previewDelay: TAKEOVER_OPEN_MS })}
      />
    </>
  );
}

/** 展开后的输出设备与音量滑条，长条里的音量键在这里伸成滑条 */
function CardVolume({ className }: { readonly className: string }) {
  const { sender, scale } = useVolumeControl();
  return (
    <div className={className}>
      <OutputDeviceButton large />
      <VolumeSlider
        sender={sender}
        scale={scale}
        variant="bar"
        large
        keyAttributes={VOLUME_SLIDER_FOCUS}
      />
    </div>
  );
}

/** 曲目与格式一起换，退场期间都照上一首的写 */
function useSwapped(refs: Parameters<typeof useTextSwap>[1]) {
  const track = useAtomValueRawSync(currentTrackAtom);
  const { format } = useAtomValueRawSync(nowPlayingAtom);
  return useTextSwap({ track, format }, refs, true);
}

interface LayerProps {
  readonly tier: Exclude<OverheadTier, 'none'>;
  readonly has: (needed: OverheadTier) => boolean;
  readonly swapped: ReturnType<typeof useSwapped>;
  /** 换曲时一起淡出淡入的那块文字 */
  readonly text: RefObject<HTMLDivElement | null>;
  readonly more: ReactNode;
}

/**
 * 长条底边的进度线，可点击、拖动与用方向键跳转。指针处的时间写在长条下方，指针路过时不出
 * 命中区不在展开卡片的触发区里：指针停在线上时，长条保持收起
 */
function StripSeek() {
  const decor = useAtomValueRawSync(seekDecorAtom);
  const preview: NonNullable<SeekBarProps['preview']> = (target) => (
    <Tooltip
      relationship="inaccessible"
      visible={target !== null}
      content={{
        children: target ? clockText(target.seconds) : '',
        style: { pointerEvents: 'none' },
      }}
      positioning={{ position: 'below', target: target?.anchor }}
      // 显示着的 Tooltip 先接走 Esc，转给进度线收起预览
      onVisibleChange={(_, data) => {
        if (data.documentKeyboardEvent) target?.dismiss();
      }}
    >
      <span hidden />
    </Tooltip>
  );
  return (
    <SeekBar
      interactive
      className={styles.edge}
      thickness={4}
      {...SEEK_FOCUS}
      {...(decor ?? { preview })}
      previewDelay={TAKEOVER_OPEN_MS}
    >
      {({ track }) => <div className={styles.line}>{track}</div>}
    </SeekBar>
  );
}

/**
 * 收起时的一层：左边是播放控制，中间是封面、曲名与艺人，底边是进度线，右边是工具键
 * 在线曲目的音质徽章排在中段右端，不在展开卡片的触发区里：停在上面长条不展开，点开是音质菜单
 */
function Strip({
  tier,
  has,
  swapped: { track, format },
  text,
  more,
  open,
}: LayerProps & { readonly open: boolean }) {
  const videoEntry = useContext(VideoEntryContext);
  const classes = useStyles();
  return (
    <>
      <div className={mergeClasses(styles.controls, classes.keys, classes.stripControls)}>
        <PlaybackControls order={has('order')} />
      </div>
      <div className={styles.info}>
        <StripSeek />
        <CoverPopout enabled={!open && track !== null}>
          <NowPlayingEntry size={STRIP_COVER} shape="bar" tip={false} />
        </CoverPopout>
        <div ref={text} className={styles.words}>
          <div className={styles.brief} {...{ [TRIGGER_ATTR]: true }}>
            <NowPlayingTitle passive className={styles.title} track={track} mv={has('basic')} />
            {has('basic') && (
              <TrackByline
                pointerOnly
                className={styles.byline}
                track={track && { ...track, album: '' }}
              />
            )}
            {tier === 'full' && track && trackOrigin(track.path) !== 'online' && (
              <FormatBadge
                className={styles.badge}
                track={track}
                reading={format}
                size="small"
                showDetail={false}
              />
            )}
          </div>
          {has('full') && track && trackOrigin(track.path) === 'online' && (
            <span ref={handOffPlayerFocus} className={styles.quality}>
              <QualityButton track={track} showDetail={false} shortName {...QUALITY_FOCUS} />
            </span>
          )}
        </div>
      </div>
      <div className={mergeClasses(styles.tools, classes.keys)}>
        {has('tools') && videoEntry}
        {has('full') && (
          <span ref={handOffPlayerFocus} className={styles.favorite}>
            <NowPlayingFavorite asKey path={track?.path} />
          </span>
        )}
        {has('basic') && <CapsuleVolume below />}
        {more}
      </div>
    </>
  );
}

/**
 * 展开后的一层：上面是封面、曲目信息与下一首，中间是进度条，底下一行左边是输出设备与音量，正中是播放控制，右边是工具键
 * 较窄的档位放不下「接下来」与音量滑条：左边换成桌面歌词与视频键，右边是音量键与 ⋯
 */
function Card({ tier, has, swapped: { track, format }, text, more }: LayerProps) {
  const display = useAtomValueRawSync(playerBarDisplayAtom);
  const videoEntry = useContext(VideoEntryContext);
  const classes = useStyles();
  const wide = has('tools');
  const keys = mergeClasses(classes.keys, wide ? classes.cardKeysWide : classes.cardKeys);
  const views = (
    <>
      <DesktopLyricsKey />
      {videoEntry}
    </>
  );
  return (
    <>
      <div className={styles.cover}>
        <NowPlayingEntry size={CARD_COVER} shape="bar" />
      </div>
      <div ref={text} className={styles.detail}>
        <NowPlayingTitle className={styles.title} track={track} />
        <TrackByline className={styles.byline} track={track} />
        <div className={styles.badges}>
          {track && trackOrigin(track.path) === 'online' ? (
            <QualityButton track={track} {...QUALITY_FOCUS} />
          ) : (
            track && <FormatBadge track={track} reading={format} size="small" />
          )}
          {display.rating && <NowPlayingRating size="compact" track={track} />}
          <NowPlayingFavorite path={track?.path} />
        </div>
      </div>
      {wide && <OverheadNext />}
      <CardSeek />
      {wide ? (
        <CardVolume className={mergeClasses(styles.volume, keys)} />
      ) : (
        <div className={mergeClasses(styles.extra, keys)}>{views}</div>
      )}
      <div
        className={mergeClasses(
          styles.controls,
          classes.keys,
          wide || tier === 'order'
            ? classes.heroWide
            : mergeClasses(classes.cardKeys, classes.hero),
        )}
      >
        <PlaybackControls />
      </div>
      <div className={mergeClasses(styles.tools, keys)}>
        {wide ? (
          <>
            {views}
            <MiniKey />
            <ImmersiveKey />
          </>
        ) : (
          <CapsuleVolume below />
        )}
        {more}
      </div>
    </>
  );
}

/**
 * 长条下面的歌词，一句原文加一行译文：没有底，不接指针，点击落到下面的页面上。从长条里弹出来，收起时缩回去
 * 卡片展开、封面放大时由样式收起。右侧卡停在歌词页，或沉浸视图、视频页在前台时也收起，缩回去之后卸下，不再取词
 * 开始弹出或缩回时报 `onMove`，长条据此推它出去或接住它；前奏、间奏与没有歌词时没有可推接的，不报
 */
function StripLyrics({
  enabled,
  onMove,
}: {
  readonly enabled: boolean;
  onMove(out: boolean): void;
}) {
  const cardPage = shownPageOf(useAtomValueRawSync(useService(rightCardKey).card.view));
  const { place } = useAtomValueRawSync(mainHistoryAtom);
  const elsewhere = cardPage === 'lyrics' || place.id === 'nowPlaying' || place.id === 'video';
  const shown = enabled && !elsewhere;
  const root = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState(shown);
  if (shown && !present) setPresent(true);
  useLayoutEffect(() => {
    if (shown || !root.current) return;
    let current = true;
    const leaving = root.current.getAnimations().map((animation) => animation.finished);
    void Promise.allSettled(leaving).then(() => {
      if (current) setPresent(false);
    });
    return () => {
      current = false;
    };
  }, [shown]);
  return (
    <div
      ref={root}
      className={styles.lyrics}
      aria-hidden
      data-tucked={!shown || undefined}
      onTransitionRun={(event) => {
        // React 给这个事件的合成对象上没有 propertyName，读原生事件的
        const { propertyName } = event.nativeEvent;
        if (event.target !== event.currentTarget || propertyName !== 'translate') return;
        if (!event.currentTarget.textContent) return;
        const popped = event.currentTarget.parentElement?.querySelector(COVER_OUT);
        onMove(shown && !popped);
      }}
    >
      {present && (
        <div data-strip-lyrics>
          <CurrentLyrics />
        </div>
      )}
    </div>
  );
}

/**
 * 主视图顶部导航行中间的播放栏，平时是一条 36 高的长条（`Strip`），展开成圆角矩形卡片（`Card`），盖在页面上，
 * 不推动别的内容
 *
 * 指针停在曲名与艺人上、点击它们或键盘聚焦到封面时展开，停在两侧的键上不展开；设置里可以改成悬停不展开。
 * 停在封面上时，封面飞到长条下方放大（`CoverPopout`）。
 * 指针离开、焦点移出、按 Esc 或在外面按下时收起，设成点击展开时指针离开不收；从里面打开的菜单开着、拖动滑条时不收。
 * 没有当前曲目时长条照样在，播放键能起播，不展开
 *
 * 展开与收起是两整层交替：外框变形，两层都随外框等比缩放，旧的一层先糊掉淡出，新的一层随后变清。
 * 卡片从指针进入长条时起挂着，展开那一刻不必再搭内容
 */
export function OverheadPlayer({ tier }: { readonly tier: Exclude<OverheadTier, 'none'> }) {
  const t = useAtomValueRawSync(translateAtom);
  const current = useAtomValueRawSync(currentTrackAtom);
  const playing = current !== null;
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const expand = useAtomValueRawSync(playerExpandAtom);
  const blur = useAtomValueRawSync(capsuleBlurAtom);
  const tint = useOverheadTint();
  const lyrics = useAtomValueRawSync(playerLyricsAtom);
  const { spectrum } = useAtomValueRawSync(playerBarDisplayAtom);
  const store = useStore();
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const root = useRef<HTMLDivElement | null>(null);
  // 引用要固定：每次渲染都换新的，React 会反复卸下再挂上，菜单里的焦点就被当成换键交接回键上
  const attach = useCallback((node: HTMLDivElement | null) => {
    root.current = node;
    const handOff = handOffPlayerFocus(node);
    return () => {
      handOff?.();
      root.current = null;
    };
  }, []);
  const shell = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const layers = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const stripText = useRef<HTMLDivElement>(null);
  const cardText = useRef<HTMLDivElement>(null);
  const [wanted, setOpen] = useState(false);
  const open = wanted && playing;
  const [present, setPresent] = useState(false);
  if (open && !present) setPresent(true);
  const swapped = useSwapped([stripText, cardText]);
  const { track } = swapped;
  // 菜单跟着正在播放的曲目，不跟着还在退场的文字，否则换曲时「更多」键会灰一下
  const menu = useNowPlayingMenu(current, PLAYER_MENU_SCOPE);
  // 最近一次操作是不是键盘。不看 `:focus-visible`：按下滑条时由代码设的焦点也会算进去
  const keyed = useRef(false);
  // 从进度线拖到曲名上松手，不算停在曲名上：指针离开曲名再回来才展开
  const dropped = useRef(false);
  const hover = useHoverPanel({
    enabled: playing && expand === 'hover',
    open,
    trigger: TRIGGER,
    panel: root,
    openMs: OPEN_MS,
    closeMs: CLOSE_MS,
    // 音量浮层或菜单开着时不展开，免得它们依附的键换位
    onOpen: () => {
      if (dropped.current || root.current?.querySelector('[aria-expanded="true"]')) return;
      setOpen(true);
    },
    onClose: () => setOpen(false),
    // 点击展开的，指针离开不收；键盘展开的，焦点移出照常收
    held: () => expand === 'click' && !keyed.current,
  });
  // 展开之前向内收紧，写在 `data-pressed` 上，展开时从收紧的位置放开。悬停展开的在等待的时间里收紧，指针路过或
  // 没能展开时复原
  const pressing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const release = () => {
    clearTimeout(pressing.current);
    delete root.current?.dataset['pressed'];
  };
  const prepare = (event: PointerEvent) => {
    const bar = root.current;
    if (
      !bar ||
      !playing ||
      open ||
      dropped.current ||
      event.pointerType === 'touch' ||
      event.buttons !== 0
    )
      return;
    if (bar.querySelector('[aria-expanded="true"]')) return;
    setPresent(true);
    if (expand !== 'hover' || reduced) return;
    bar.dataset['pressed'] = '';
    clearTimeout(pressing.current);
    pressing.current = setTimeout(release, OPEN_MS * 2);
  };
  const opensMenu = (target: EventTarget) =>
    !menu.more.disabled &&
    target instanceof Element &&
    (root.current?.contains(target) ?? false) &&
    PLAYER_MENU_SCOPE.accepts(target);
  const press = ({ button, target }: PointerEvent) => {
    const bar = root.current;
    if (!bar) return;
    if (button === 0 && expand === 'click' && playing && inTrigger(target))
      bar.dataset['pressed'] = '';
    if (button !== 2 || !opensMenu(target)) return;
    // 接下来要弹菜单，停掉等待中的展开
    hover.onPointerEnter();
    release();
    if (!reduced && shell.current && content.current) pressBar(shell.current, content.current);
  };
  // 卡片展开、收起时外壳自己在变形，不再推接歌词
  const toss = (out: boolean) => {
    const bar = root.current;
    if (!bar || reduced || open || bar.querySelector('[data-morph]')) return;
    if (shell.current && content.current)
      (out ? throwLyrics : catchLyrics)(shell.current, content.current);
  };
  const drawn = useRef(open);
  const morph = useRef<Morph | null>(null);
  useLayoutEffect(() => {
    if (drawn.current === open) return;
    drawn.current = open;
    const from = morph.current?.stop() ?? null;
    morph.current = null;
    if (reduced || !root.current || !shell.current || !content.current) return;
    if (!layers.current || !strip.current || !card.current) return;
    morph.current = startMorph(
      {
        bar: root.current,
        shell: shell.current,
        content: content.current,
        layers: layers.current,
        strip: strip.current,
        card: card.current,
      },
      open,
      from,
    );
  }, [open, reduced]);
  useEffect(() => () => void morph.current?.stop(), []);
  useEffect(() => () => clearTimeout(pressing.current), []);
  // 栏上任意处的滚轮都转给此刻的音量键或滑条，由它调音量并显示数值。菜单与浮层里的滚轮也沿组件树冒上来，不算
  const onWheel = ({ target, nativeEvent }: ReactWheelEvent) => {
    const bar = root.current;
    if (!bar || !(target instanceof Element) || !bar.contains(target)) return;
    const volume = [...bar.querySelectorAll(VOLUME)].find((node) => !node.closest('[inert]'));
    if (!volume || target.closest(VOLUME_AREA)) return;
    volume.dispatchEvent(new WheelEvent('wheel', nativeEvent));
  };
  // 键盘展开与按 Esc 收起时，焦点从一层的封面移到另一层的封面
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    (open ? card : strip).current
      ?.querySelector<HTMLElement>(`[${PLAYER_KEY_ATTR}="cover"]`)
      ?.focus();
    refocus.current = false;
  }, [open]);
  const markInside = useLightDismiss({
    id: 'player.overhead',
    open,
    panel: root,
    onDismiss(escape) {
      refocus.current = escape && (root.current?.contains(document.activeElement) ?? false);
      setOpen(false);
    },
  });
  // 按 Tab 走到封面才展开。从沉浸视图、菜单或别的窗口回来时，焦点也会还到封面上，那时没有 Tab，不展开
  const onKeyUpCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') keyed.current = true;
    if (event.key !== 'Tab' || open || !playing || !(event.target instanceof Element)) return;
    if (!event.target.closest(`[${PLAYER_KEY_ATTR}="cover"]`)) return;
    refocus.current = true;
    setOpen(true);
  };
  // 指针到了外面：从里面打开的菜单或浮层开着时先不收。鼠标点过的键还留着焦点，不因此一直开着；键盘的焦点照常留住
  const leaving = useRef(false);
  const leave = () => {
    if (leaving.current || root.current?.querySelector('[aria-expanded="true"]')) return;
    leaving.current = true;
    const focused = document.activeElement;
    if (open && focused instanceof HTMLElement && root.current?.contains(focused)) {
      if (expand === 'hover' && !keyed.current) focused.blur();
    }
    hover.onPointerLeave();
  };
  // 触屏抬手也算离开，不据此收起，由在外面按下收起
  const onPointerLeave = (event: PointerEvent) => {
    release();
    if (event.pointerType !== 'touch') leave();
  };
  // 在菜单里选完一项，菜单在指针下消失，不会再有离开的事件；之后指针在外面移动时补上。
  // 里外按 React 组件树认，经 Portal 挂出去的菜单也算里面
  const within = useRef(false);
  const latestLeave = useRef(leave);
  useEffect(() => {
    latestLeave.current = leave;
  });
  useEffect(() => {
    if (!open) return;
    const onMove = (event: globalThis.PointerEvent) => {
      const inside = within.current;
      within.current = false;
      if (!inside && event.pointerType !== 'touch') latestLeave.current();
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [open]);
  const lyricsItems: readonly TrackMenuItem[] = [
    {
      kind: 'command',
      id: 'lyrics-below',
      label: t('player.lyricsBelow'),
      check: 'checkbox',
      checked: lyrics,
      onSelect: () => choosePlayerLyrics(store, !lyrics),
    },
    divider('lyrics-below-divider'),
  ];
  const rank = TIERS.indexOf(tier);
  const has = (needed: OverheadTier) => rank <= TIERS.indexOf(needed);
  const more = (
    <Tooltip content={t('common.more')} relationship="label">
      <Button
        appearance="subtle"
        className={mergeClasses(viewControls.icon, classes.key)}
        icon={<MoreHorizontal20Regular />}
        {...menu.more}
        {...{ [PLAYER_KEY_ATTR]: 'more' }}
      />
    </Tooltip>
  );
  return (
    <div
      ref={attach}
      className={mergeClasses(styles.root, tint.className)}
      style={{ ...overheadSprings(reduced), ...tint.style }}
      role="group"
      aria-label={t('player.nowPlaying')}
      data-overhead-player
      data-tier={tier}
      data-open={open || undefined}
      data-expand={playing ? expand : undefined}
      data-solid={!blur || undefined}
      data-rating-host
      {...hover}
      onPointerLeave={onPointerLeave}
      onPointerMoveCapture={() => {
        within.current = true;
        leaving.current = false;
      }}
      onPointerDownCapture={(event) => {
        keyed.current = false;
        markInside();
        press(event);
      }}
      onPointerUpCapture={({ target, clientX, clientY }) => {
        release();
        dropped.current =
          target instanceof Element &&
          target.closest('[role="slider"]') !== null &&
          inTrigger(document.elementFromPoint(clientX, clientY));
      }}
      onPointerCancelCapture={release}
      onKeyUpCapture={onKeyUpCapture}
      onTransitionEnd={(event) => {
        // 长条的缩放走完，收起才算结束
        if (event.target === strip.current && event.nativeEvent.propertyName === 'scale' && !open)
          setPresent(false);
      }}
      onWheel={onWheel}
      {...menu.trigger}
    >
      <StripLyrics enabled={lyrics && playing} onMove={toss} />
      <div className={mergeClasses(styles.shell, classes.surface)} aria-hidden ref={shell}>
        {spectrum && <BeatLight />}
      </div>
      <div ref={content} className={styles.content}>
        <div ref={layers} className={styles.layers}>
          <div
            ref={strip}
            className={styles.strip}
            inert={open}
            onPointerOver={(event) => {
              if (inTrigger(event.target) && !inTrigger(event.relatedTarget)) prepare(event);
            }}
            onPointerOut={(event) => {
              if (!inTrigger(event.target) || inTrigger(event.relatedTarget)) return;
              release();
              dropped.current = false;
              if (!open) setPresent(false);
            }}
            onClick={(event) => {
              const target = event.target as Element;
              if (target.closest(TRIGGER) && !target.closest('button, [role="button"]'))
                setOpen(true);
            }}
          >
            <Strip
              tier={tier}
              has={has}
              swapped={swapped}
              text={stripText}
              more={more}
              open={open}
            />
          </div>
          {present && track && (
            <div ref={card} className={styles.card} inert={!open}>
              <Card tier={tier} has={has} swapped={swapped} text={cardText} more={more} />
            </div>
          )}
        </div>
      </div>
      <NowPlayingMenu
        at={menu.at}
        extraItems={lyricsItems}
        surfaceAttributes={MORE_SURFACE_ATTRIBUTES}
        onClose={menu.close}
      />
    </div>
  );
}
