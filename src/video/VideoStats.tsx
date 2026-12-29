import { Button, MenuItemCheckbox, type MenuProps } from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import type { MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync } from 'jotai/react';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { defineLocalPref, ON_OFF } from '../kit/localPref.ts';
import { currentTrackAtom } from '../playback/playback.ts';
import type { PositionClockService } from '../playback/positionClock.ts';
import { videoCodecName } from '../track/mediaKind.ts';
import styles from './VideoStats.module.css';

/** 浮层每隔这么多毫秒重读一次 */
const REFRESH_MS = 1000;
/** 菜单里勾选项的组名 */
const CHECK_NAME = 'videoStats';

/** 统计信息浮层开着没有，所有视频共用一份 */
const statsPref = defineLocalPref<boolean>({
  key: 'default-theme.video.stats.v1',
  fallback: false,
  ...ON_OFF,
});

export interface VideoStatsToggle {
  readonly shown: boolean;
  set(shown: boolean): void;
}

/** 统计信息浮层的开关；改了立即生效并记住 */
export function useVideoStatsToggle(): VideoStatsToggle {
  const [shown, setShown] = useState(() => statsPref.read());
  return {
    shown,
    set: (value) => {
      setShown(value);
      statsPref.write(value);
    },
  };
}

/** 放「统计信息」勾选项的菜单要带上这几项 */
export function statsMenuProps(
  stats: VideoStatsToggle,
): Pick<MenuProps, 'checkedValues' | 'hasCheckmarks' | 'onCheckedValueChange'> {
  return {
    hasCheckmarks: true,
    checkedValues: { [CHECK_NAME]: stats.shown ? [CHECK_NAME] : [] },
    onCheckedValueChange: (_, data) => {
      if (data.name === CHECK_NAME) stats.set(data.checkedItems.includes(CHECK_NAME));
    },
  };
}

/** 菜单里的「统计信息」，画面右键菜单与「视频选项」共用 */
export function StatsItem() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <MenuItemCheckbox name={CHECK_NAME} value={CHECK_NAME}>
      {t('video.stats')}
    </MenuItemCheckbox>
  );
}

interface StatsSample {
  /** 读数时刻，毫秒 */
  readonly at: number;
  /** 画面元素占的 CSS 像素与设备像素比 */
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly dropped: number;
  readonly total: number;
  /** 跟随器追偏差时会把画面的播放速率调离 1 */
  readonly rate: number;
  /** 秒，正值是画面超前 */
  readonly drift: number;
  /** 当前位置之后已缓冲的秒数；当前位置不在已缓冲的区间里时为 0 */
  readonly ahead: number;
}

/** 走势线留最近这么多次读数 */
const HISTORY = 30;
/** 音画偏差的走势线至少按这么多秒画满幅，偏差小时抖动不被放大 */
const DRIFT_SCALE = 0.05;
/** 缓冲余量的走势线至少按这么多秒画满幅 */
const AHEAD_SCALE = 1;

/** H.273 的色彩原色、传输特性与矩阵系数编号，名字照 FFmpeg；2 是未指定，不在表里的照编号写 */
const PRIMARIES: Readonly<Record<number, string>> = {
  1: 'bt709',
  5: 'bt470bg',
  6: 'smpte170m',
  9: 'bt2020',
  11: 'smpte431',
  12: 'smpte432',
};
const TRANSFERS: Readonly<Record<number, string>> = {
  1: 'bt709',
  6: 'smpte170m',
  8: 'linear',
  13: 'iec61966-2-1',
  14: 'bt2020-10',
  15: 'bt2020-12',
  16: 'smpte2084',
  18: 'arib-std-b67',
};
const MATRICES: Readonly<Record<number, string>> = {
  0: 'gbr',
  1: 'bt709',
  5: 'bt470bg',
  6: 'smpte170m',
  9: 'bt2020nc',
  10: 'bt2020c',
  14: 'ictcp',
};

function colorName(names: Readonly<Record<number, string>>, id: number | undefined) {
  return id === undefined || id === 2 ? null : (names[id] ?? String(id));
}

/** 几个量写成「A / B」，缺的写破折号；全缺时不列这一行 */
function slashed(...parts: (string | null)[]) {
  return parts.every((part) => part === null) ? null : parts.map((part) => part ?? '—').join(' / ');
}

function sample(video: HTMLVideoElement, target: number): StatsSample {
  const quality = video.getVideoPlaybackQuality();
  const now = video.currentTime;
  let ahead = 0;
  for (let index = 0; index < video.buffered.length; index += 1) {
    if (video.buffered.start(index) <= now && now <= video.buffered.end(index))
      ahead = video.buffered.end(index) - now;
  }
  return {
    at: Date.now(),
    viewWidth: video.clientWidth,
    viewHeight: video.clientHeight,
    scale: window.devicePixelRatio,
    width: video.videoWidth,
    height: video.videoHeight,
    rate: video.playbackRate,
    dropped: quality.droppedVideoFrames,
    total: quality.totalVideoFrames,
    drift: now - target,
    ahead,
  };
}

/** 最近几次读数的走势线，最新的在右；signed 时以中线为零，正值朝上 */
function Sparkline({
  values,
  scale,
  signed = false,
}: {
  readonly values: readonly number[];
  readonly scale: number;
  readonly signed?: boolean;
}) {
  const base = signed ? 0.5 : 1;
  const first = HISTORY - values.length;
  const points = values
    .map((value, index) => {
      const ratio = Math.max(-1, Math.min(value / scale, 1));
      return `${first + index},${base - ratio * base}`;
    })
    .join(' ');
  return (
    <svg
      className={styles.chart}
      viewBox={`0 0 ${HISTORY - 1} 1`}
      preserveAspectRatio="none"
      aria-hidden
    >
      {signed && <line className={styles.axis} x1={0} x2={HISTORY - 1} y1={base} y2={base} />}
      <polygon
        className={styles.area}
        points={`${first},${base} ${points} ${HISTORY - 1},${base}`}
      />
      <polyline className={styles.line} points={points} />
    </svg>
  );
}

interface StatsRow {
  readonly label: MessageKey;
  readonly value: string | null;
  readonly chart?: ReactNode;
}

/**
 * 画面左上角的统计信息面板，每秒重读一次。面板接鼠标，文字可选中复制，点它不会暂停画面。
 * 音画偏差是画面时间减去跟随器的目标位置，用户在「音画同步」里设的偏移已算在目标里，不计入偏差
 */
export function VideoStatsOverlay({
  findVideo,
  clock,
  offset,
  track,
  belowTitle,
  onClose,
}: {
  readonly findVideo: () => HTMLVideoElement | null;
  readonly clock: Pick<PositionClockService, 'position'>;
  /** 跟随器的目标位置比宿主播放位置多出的秒数：章节起点加音画同步的偏移 */
  readonly offset: number;
  /** 画面的视频轨，给源的分辨率与帧率、编码、色彩与码率；没有时这几项缺省 */
  readonly track: MediaContainerTrack | null;
  /** 全窗口时让开顶部的标题条 */
  readonly belowTitle: boolean;
  readonly onClose: () => void;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const audio = useAtomValueRawSync(currentTrackAtom);
  const [samples, setSamples] = useState<readonly StatsSample[]>([]);
  useEffect(() => {
    const read = () => {
      const video = findVideo();
      if (!video) return;
      const next = sample(video, clock.position() + offset);
      setSamples((list) => [...list.slice(1 - HISTORY), next]);
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => clearInterval(timer);
  }, [findVideo, clock, offset]);
  const current = samples.at(-1);
  if (!current) return null;
  const format = (value: number, options: Intl.NumberFormatOptions = {}) =>
    new Intl.NumberFormat(locale, options).format(value);
  // 帧率：两次读数之间新解出的帧数除以间隔；暂停时没有新帧，不写帧率
  const previous = samples.at(-2);
  const decoded =
    previous && current.total > previous.total && current.at > previous.at
      ? ((current.total - previous.total) * 1000) / (current.at - previous.at)
      : null;
  const range =
    track?.fullRange === undefined
      ? null
      : t(track.fullRange ? 'video.statsFullRange' : 'video.statsLimitedRange');
  const size = (width: number, height: number, fps: number | null | undefined, digits: number) =>
    `${width}×${height}${fps ? `@${format(fps, { maximumFractionDigits: digits })}` : ''}`;
  const aheads = samples.map((item) => item.ahead);
  const drifts = samples.map((item) => item.drift);
  const rows: StatsRow[] = [
    {
      label: 'video.statsViewport',
      value: `${current.viewWidth}×${current.viewHeight}*${format(current.scale, { maximumFractionDigits: 2 })} / ${t(
        'video.statsDroppedOf',
        { dropped: format(current.dropped), total: format(current.total) },
      )}`,
    },
    {
      label: 'video.statsResolution',
      value: current.width
        ? slashed(
            size(current.width, current.height, decoded, 0),
            track?.width && track.height
              ? size(track.width, track.height, track.frameRate, 3)
              : null,
          )
        : null,
    },
    {
      label: 'video.statsCodecs',
      value: slashed(
        track?.codec
          ? `${videoCodecName(track.codec)}${track.codecs ? ` (${track.codecs})` : ''}`
          : null,
        audio?.codec || null,
      ),
    },
    {
      label: 'trackInfo.bitrate',
      value: slashed(
        track?.bitrate
          ? `${format(track.bitrate / 1000, { maximumFractionDigits: 0 })} kbps`
          : null,
        // 宿主报的音频码率单位就是 kbps
        audio?.bitrate ? `${format(audio.bitrate)} kbps` : null,
      ),
    },
    {
      label: 'video.statsAudioFormat',
      value: slashed(
        audio?.sampleRate
          ? `${format(audio.sampleRate / 1000, { maximumFractionDigits: 1 })} kHz`
          : null,
        audio?.channels ? format(audio.channels) : null,
      ),
    },
    {
      label: 'video.statsColor',
      value: slashed(
        colorName(PRIMARIES, track?.colorPrimaries),
        colorName(TRANSFERS, track?.colorTransfer),
        colorName(MATRICES, track?.colorMatrix),
      ),
    },
    {
      label: 'video.statsDepth',
      value: slashed(track?.bitDepth ? `${track.bitDepth} bit` : null, range),
    },
    {
      label: 'video.statsRate',
      value: `${format(current.rate, { minimumFractionDigits: 3, maximumFractionDigits: 3 })}×`,
    },
    {
      label: 'video.statsDrift',
      value: `${format(current.drift * 1000, { maximumFractionDigits: 0, signDisplay: 'exceptZero' })} ms`,
      chart: (
        <Sparkline values={drifts} scale={Math.max(DRIFT_SCALE, ...drifts.map(Math.abs))} signed />
      ),
    },
    {
      label: 'video.statsBuffered',
      value: `${format(current.ahead, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`,
      chart: <Sparkline values={aheads} scale={Math.max(AHEAD_SCALE, ...aheads)} />,
    },
  ];
  const closeLabel = t('video.statsClose');
  return (
    <div className={styles.panel} data-below-title={belowTitle || undefined}>
      <dl className={styles.stats}>
        {rows.map(({ label, value, chart }) =>
          value === null ? null : (
            <Fragment key={label}>
              <dt>{t(label)}</dt>
              <dd>
                {chart}
                <span>{value}</span>
              </dd>
            </Fragment>
          ),
        )}
      </dl>
      <Tooltip content={closeLabel} relationship="label">
        <Button
          appearance="subtle"
          size="small"
          className={controls.icon}
          icon={<Dismiss16Regular />}
          onClick={onClose}
        />
      </Tooltip>
    </div>
  );
}
