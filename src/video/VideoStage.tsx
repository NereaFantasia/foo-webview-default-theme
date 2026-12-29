import { Button, Spinner } from '@fluentui/react-components';
import {
  ArrowClockwise20Regular,
  FolderSearch20Regular,
  VideoOff48Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import type { MessageKey } from '../i18n/en.ts';
import type { VideoBindings } from './videoContext.ts';
import { useVideoElement, type VideoElementStatus } from './useVideoElement.ts';
import { useDelayedFlag } from './useDelayedFlag.ts';
import { FadeImage } from '../kit/FadeImage.tsx';
import { useWakeLock } from '../kit/useWakeLock.ts';
import type { VideoFit } from './VideoControls.tsx';
import { VideoTheme } from './VideoTheme.tsx';
import { SubtitleLayer } from './subtitles/SubtitleLayer.tsx';
import styles from './VideoStage.module.css';

/** 卡住多久才显示「正在缓冲」，毫秒 */
const BUFFERING_DELAY_MS = 500;

export function VideoStage({
  bindings,
  active,
  fit,
  dark,
  raised,
  toolbarEdge,
  syncMs,
  onStatus,
}: {
  readonly bindings: VideoBindings;
  readonly active: boolean;
  readonly fit: VideoFit;
  /** 盖住整个窗口时没有外壳可跟，占位也用深色 */
  readonly dark: boolean;
  /** 控制条正盖在画面底部，底部的字幕要让开 */
  readonly raised: boolean;
  /** 内嵌时工具条贴着的边；控件出现时那条边上的字幕让开 */
  readonly toolbarEdge: 'top' | 'bottom' | null;
  /** 音画同步的偏移，毫秒，正值是画面提前 */
  readonly syncMs: number;
  readonly onStatus: (status: VideoElementStatus) => void;
}) {
  const state = useAtomValueRawSync(bindings.service.state);
  const playback = useAtomValueRawSync(bindings.playback);
  const t = useAtomValueRawSync(translateAtom);
  const video = useRef<HTMLVideoElement>(null);
  const [retry, setRetry] = useState(0);
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const status = useVideoElement(
    video,
    state.candidate?.path ?? state.path,
    state.timelineOffset + syncMs / 1000,
    {
      opened: playback.opened,
      resuming: playback.resuming,
      stalled: playback.stalled,
      keepFrame: state.status === 'loading' || state.status === 'ready',
      active,
      retry,
      ...(state.candidate ? { onSwitch: state.candidate.complete } : {}),
      ...(state.online ? { renew: bindings.service.renew } : {}),
    },
  );
  useEffect(() => onStatus(status), [status, onStatus]);
  // 换源时元素显示留下的上一帧，画面照常显示，不换成封面
  const picture =
    (state.status === 'ready' && (status === 'ready' || status === 'buffering')) ||
    ((state.status === 'ready' || state.status === 'loading') && status === 'switching');
  useWakeLock(active && picture && playback.playing && status === 'ready');
  let message: MessageKey | null = null;
  if (state.status === 'idle') message = 'player.idle';
  else if (state.status === 'none') message = 'video.none';
  else if (state.status === 'container') message = 'video.container';
  else if (state.status === 'subsong') message = 'video.subsong';
  else if (state.status === 'failed') message = 'video.sourceFailed';
  else if (state.status === 'loading' || status === 'loading' || status === 'switching')
    message = 'video.loading';
  else if (status === 'unsupported') message = 'video.unsupported';
  else if (status === 'failed') message = 'video.failed';
  else if (status === 'buffering' || (status === 'ready' && playback.stalled))
    message = 'video.buffering';
  // 有画面时缓冲与换源的加载提示盖在画面上。拖进度、暂停后继续都要让解码器从前一个关键帧重新解到落点，
  // 常常卡几十到几百毫秒；很快换好的源也一样。这样的短暂停顿不提示，卡住满一段时间才提示
  const overlay = picture && (message === 'video.buffering' || message === 'video.loading');
  const lasting = useDelayedFlag(overlay, BUFFERING_DELAY_MS);
  if (overlay && !lasting) message = null;
  // 没有可看的画面时，状态与入口都写在占位画面里，成一组居中；只有缓冲与换源的加载是盖在画面上的短暂提示
  // 空闲与没有视频不写说明文字，状态以分组名交给读屏用户。空闲时占位里放浏览视频的入口；放的不是视频时
  // 只留封面，浏览入口在页头
  const prompt = message === 'player.idle' || message === 'video.none';
  const retryable =
    message === 'video.failed' ||
    message === 'video.sourceFailed' ||
    message === 'video.unsupported';
  let action: {
    readonly label: MessageKey;
    readonly icon: ReactElement;
    readonly run: () => void;
  } | null = null;
  if (message === 'player.idle') {
    action = { label: 'video.browse', icon: <FolderSearch20Regular />, run: bindings.browse };
  } else if (retryable) {
    action = {
      label: 'video.retry',
      icon: <ArrowClockwise20Regular />,
      run: () => {
        if (state.status === 'failed') bindings.service.retry();
        else setRetry((value) => value + 1);
      },
    };
  }
  const poster = (
    <div
      className={styles.poster}
      role={prompt ? 'group' : undefined}
      aria-label={prompt && message ? t(message) : undefined}
    >
      {playback.cover && playback.cover !== failedCover ? (
        <FadeImage src={playback.cover} alt="" onError={() => setFailedCover(playback.cover)} />
      ) : (
        <VideoOff48Regular className={styles.posterIcon} />
      )}
      {message && !prompt && (
        <div className={styles.status} role="status">
          {message === 'video.loading' && <Spinner size="tiny" aria-hidden />}
          <span>{t(message, state.format ? { format: state.format } : undefined)}</span>
        </div>
      )}
      {action && (
        <Button appearance="primary" size="large" icon={action.icon} onClick={action.run}>
          {t(action.label)}
        </Button>
      )}
    </div>
  );
  return (
    <div className={styles.root} data-video-status={message ?? 'ready'}>
      {/* 画面与它的黑边固定深色；没有画面时底透明，内嵌的占位坐在内容卡的阅读面上 */}
      <VideoTheme>
        <div className={styles.screen} data-solid={picture || dark || undefined}>
          <video
            ref={video}
            muted
            playsInline
            disablePictureInPicture
            className={styles.picture}
            data-fit={fit}
            data-visible={picture || undefined}
            aria-label={t('place.video')}
          />
        </div>
      </VideoTheme>
      {picture && (
        <SubtitleLayer
          video={video}
          subtitles={bindings.subtitles}
          raised={raised}
          toolbarEdge={toolbarEdge}
          expanded={dark}
        />
      )}
      {!picture && (dark ? <VideoTheme>{poster}</VideoTheme> : poster)}
      {overlay && message && (
        <VideoTheme>
          <div className={styles.notice} role="status">
            <Spinner size="tiny" aria-hidden />
            <span>{t(message)}</span>
          </div>
        </VideoTheme>
      )}
    </div>
  );
}
