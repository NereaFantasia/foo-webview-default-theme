import {
  Button,
  MenuItem,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Field,
  Input,
} from '@fluentui/react-components';
import {
  ArrowNext16Regular,
  ArrowPrevious16Regular,
  Clock16Regular,
  ImageCopy20Regular,
  SaveImage20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { canvasPng, savePng } from '../host/saveImage.ts';
import { translateAtom } from '../i18n/locale.ts';
import { Dialog, useDialogExit } from '../motion/Surfaces.tsx';
import { keyHint } from '../nav/commandRegistry.ts';
import { VIDEO_KEYS } from '../nav/videoKeys.ts';
import { clockText, parseClock } from '../playback/seekDraft.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import type { VideoBindings } from './videoContext.ts';
import type { VideoChapters } from './VideoChapters.tsx';
import type { OsdMessage } from './VideoOsd.tsx';

/** 容器没报帧率、播放时也还没量出来时按这个帧率走帧 */
const FALLBACK_FPS = 30;
/** 量帧率要看到的相邻帧数 */
const FRAME_SAMPLES = 12;

/**
 * 播放时量出的帧率，给容器与后端都没报帧率的源用（分片 MP4、没写帧时长的 MKV、取不到画面参数的在线视频）。
 * 相邻两帧的媒体时间之差取最小值：丢帧时差值成倍，最小值仍是一帧的长度。可变帧率时得到的是最高帧率，
 * 帧时长交替的源（如 B 站在 528 与 544 之间交替）也偏高。每个源量满一次就停，暂停期间不出帧，不量
 */
function useMeasuredFrameRate(
  surface: RefObject<HTMLElement | null>,
  source: string | null,
): number | undefined {
  const [measured, setMeasured] = useState<{
    readonly source: string;
    readonly fps: number;
  } | null>(null);
  useEffect(() => {
    const video = surface.current?.querySelector('video');
    if (!source || !video || !('requestVideoFrameCallback' in video)) return;
    let last: number | null = null;
    let shortest = Infinity;
    let samples = 0;
    const onFrame = (_: number, frame: VideoFrameCallbackMetadata) => {
      if (last !== null && frame.mediaTime > last) {
        shortest = Math.min(shortest, frame.mediaTime - last);
        samples += 1;
      }
      last = frame.mediaTime;
      if (samples < FRAME_SAMPLES) handle = video.requestVideoFrameCallback(onFrame);
      else setMeasured({ source, fps: Math.round(1000 / shortest) / 1000 });
    };
    let handle = video.requestVideoFrameCallback(onFrame);
    return () => video.cancelVideoFrameCallback(handle);
  }, [surface, source]);
  return measured?.source === source ? measured.fps : undefined;
}

export interface VideoTools {
  /** 把当前画面按原始分辨率写进剪贴板，只有画面，不含控件、字幕与按键提示；结果出按键提示 */
  copyFrame(): void;
  /** 选位置把当前画面存成 PNG，原始分辨率，只有画面；写完与失败出按键提示，取消时不出 */
  saveFrame(): void;
  /** 暂停时走一帧；播放中只暂停，不走帧 */
  stepFrame(direction: -1 | 1): void;
  openJump(): void;
  /** 「跳转到时间」对话框；没打开时为 null */
  readonly dialog: ReactNode;
}

/**
 * 调用时就把画面按原始分辨率画进 canvas，答编码 PNG 的 Promise；画面还没有尺寸时答 null。
 * 读出画面要求媒体元素以匿名跨源加载，跟随器已这样设置
 */
function framePng(video: HTMLVideoElement): Promise<Blob> | null {
  if (video.videoWidth === 0 || video.videoHeight === 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(video, 0, 0);
  return canvasPng(canvas);
}

async function copyFrame(video: HTMLVideoElement): Promise<boolean> {
  try {
    const png = framePng(video);
    if (!png) return false;
    // 交给剪贴板的是 Promise：编码 PNG 的这段时间里，写入仍算在这次操作里
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  } catch {
    return false;
  }
}

/** 缺省文件名是片名加画面所在的时刻，如「片名 1.23.45」 */
const frameName = (title: string, seconds: number) =>
  `${title.trim()} ${clockText(seconds).replace(/:/g, '.')}`.trim();

/** 先画下这一帧再弹保存对话框：对话框开着时画面还在走。取消时答 null */
async function saveFrame(
  video: HTMLVideoElement,
  title: string,
  text: { readonly title: string; readonly filter: string },
): Promise<boolean | null> {
  try {
    const png = framePng(video);
    return png ? await savePng(png, { ...text, name: frameName(title, video.currentTime) }) : false;
  } catch {
    return false;
  }
}

export function useVideoTools({
  bindings,
  chapters,
  surface,
  notify,
  onDialogClosed,
}: {
  readonly bindings: Pick<VideoBindings, 'service' | 'playback' | 'toggle'>;
  readonly chapters: Pick<VideoChapters, 'position' | 'duration' | 'seekTo' | 'seekBy'>;
  /** 画面所在的容器，从里面取媒体元素 */
  readonly surface: RefObject<HTMLElement | null>;
  readonly notify: (message: OsdMessage) => void;
  readonly onDialogClosed: () => void;
}): VideoTools {
  const state = useAtomValueRawSync(bindings.service.state);
  const playback = useAtomValueRawSync(bindings.playback);
  const t = useAtomValueRawSync(translateAtom);
  const [jumping, setJumping] = useState(false);
  const measured = useMeasuredFrameRate(surface, state.path);
  return {
    copyFrame() {
      const video = surface.current?.querySelector('video');
      void (video ? copyFrame(video) : Promise.resolve(false)).then((ok) =>
        notify({ key: ok ? 'video.frameCopied' : 'video.copyFrameFailed' }),
      );
    },
    saveFrame() {
      const video = surface.current?.querySelector('video');
      const text = { title: t('video.saveFrameTitle'), filter: t('video.pngFile') };
      void (video ? saveFrame(video, playback.title, text) : Promise.resolve(false)).then((ok) => {
        if (ok !== null) notify({ key: ok ? 'video.frameSaved' : 'video.saveFrameFailed' });
      });
    },
    stepFrame(direction) {
      if (playback.playing) return bindings.toggle();
      const fps = state.track?.frameRate || measured;
      chapters.seekBy(direction / (fps || FALLBACK_FPS));
      // 只差一帧，画面上看不出走没走。知道帧率时写出走到第几帧：从 1 数，按整个文件的时间轴算；
      // 可变帧率的文件按平均帧率估。帧率未知时按缺省帧率走，帧号不可信，只写方向
      if (!fps) return notify({ key: direction > 0 ? 'video.frameForward' : 'video.frameBack' });
      const total = Math.max(1, Math.round(chapters.duration * fps));
      const at = Math.min(Math.max(chapters.position + direction / fps, 0), chapters.duration);
      notify({
        key: 'video.osdFrame',
        params: { n: Math.min(total, Math.round(at * fps) + 1), total },
      });
    },
    openJump: () => setJumping(true),
    dialog: jumping ? (
      <JumpDialog
        position={chapters.position}
        duration={chapters.duration}
        onJump={chapters.seekTo}
        onClose={() => {
          setJumping(false);
          onDialogClosed();
        }}
      />
    ) : null,
  };
}

function JumpDialog({
  position,
  duration,
  onJump,
  onClose,
}: {
  readonly position: number;
  readonly duration: number;
  readonly onJump: (seconds: number) => void;
  readonly onClose: () => void;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const exit = useDialogExit(onClose);
  const [text, setText] = useState(() => clockText(position));
  const [error, setError] = useState<string | null>(null);
  function submit(): void {
    const seconds = parseClock(text);
    if (seconds === null) return setError(t('video.jumpUnreadable'));
    if (seconds > duration)
      return setError(t('video.jumpBeyond', { duration: clockText(duration) }));
    onJump(seconds);
    exit.close();
  }
  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, data) => {
        if (!data.open) exit.close();
      }}
    >
      <DialogSurface>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogBody>
            <DialogTitle>{t('video.jumpTitle')}</DialogTitle>
            <DialogContent>
              <Field
                label={t('video.jumpTime')}
                validationState={error ? 'error' : 'none'}
                validationMessage={error}
              >
                <Input
                  className={controls.field}
                  value={text}
                  autoFocus
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(_, data) => {
                    setText(data.value);
                    setError(null);
                  }}
                />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" type="submit">
                {t('video.jumpGo')}
              </Button>
              <Button className={controls.field} onClick={exit.close}>
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** 菜单里的「跳转到时间…」「逐帧前进」「逐帧后退」，画面右键菜单与「视频选项」共用 */
export function TimeToolItems({
  tools,
  available,
  canSeek,
}: {
  readonly tools: VideoTools;
  readonly available: boolean;
  readonly canSeek: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <MenuItem
        icon={<Clock16Regular />}
        secondaryContent={keyHint(VIDEO_KEYS.jumpTo)}
        disabled={!canSeek}
        onClick={tools.openJump}
      >
        {t('video.jumpTo')}
      </MenuItem>
      <MenuItem
        icon={<ArrowNext16Regular />}
        secondaryContent={keyHint(VIDEO_KEYS.frameForward)}
        disabled={!available || !canSeek}
        onClick={() => tools.stepFrame(1)}
      >
        {t('video.frameForward')}
      </MenuItem>
      <MenuItem
        icon={<ArrowPrevious16Regular />}
        secondaryContent={keyHint(VIDEO_KEYS.frameBack)}
        disabled={!available || !canSeek}
        onClick={() => tools.stepFrame(-1)}
      >
        {t('video.frameBack')}
      </MenuItem>
    </>
  );
}

/** 菜单里的「复制当前画面」「将当前画面另存为…」，画面右键菜单与「视频选项」共用 */
export function FrameItems({
  tools,
  available,
}: {
  readonly tools: VideoTools;
  readonly available: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <MenuItem icon={<ImageCopy20Regular />} disabled={!available} onClick={tools.copyFrame}>
        {t('video.copyFrame')}
      </MenuItem>
      <MenuItem icon={<SaveImage20Regular />} disabled={!available} onClick={tools.saveFrame}>
        {t('video.saveFrame')}
      </MenuItem>
    </>
  );
}
