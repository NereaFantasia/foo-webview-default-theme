import { useAtomValueRawSync } from 'jotai/react';
import { useRef, type RefObject } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import {
  sameChord,
  type CommandSpec,
  type KeyChord,
  type KeyInput,
} from '../nav/commandRegistry.ts';
import { FULLSCREEN_KEYS } from '../nav/fullscreenCommand.ts';
import { pageOwnsKey } from '../nav/keyFocus.ts';
import { focusOnOtherSurface } from '../nav/surfaceFocus.ts';
import { useCommand } from '../nav/useCommand.ts';
import { VIDEO_KEYS, VIDEO_SEEK_LONG_SECONDS, VIDEO_SEEK_SECONDS } from '../nav/videoKeys.ts';
import { PLAY_PAUSE_KEYS } from '../playback/playPauseCommand.ts';
import type { VideoChapters } from './VideoChapters.tsx';
import type { VideoTools } from './VideoTools.tsx';
import type { VideoBindings, VideoPlayback } from './videoContext.ts';
import type { OsdMessage } from './VideoOsd.tsx';
import { subtitleName } from './subtitles/SubtitleMenu.tsx';

/** 按住逐帧键时两帧之间至少隔这么久，毫秒；大致是宿主一次跳转来回的时间，宿主更慢时画面会落后于按键 */
const FRAME_REPEAT_MS = 120;

/** 跳转、音量与章节的键：画面上的按键提示已经说明了结果，按下时不唤出控件，也不推迟控件隐藏 */
const HINTED_KEYS: readonly KeyChord[] = [
  ...VIDEO_KEYS.volumeUp,
  ...VIDEO_KEYS.volumeDown,
  ...VIDEO_KEYS.mute,
  ...VIDEO_KEYS.back,
  ...VIDEO_KEYS.forward,
  ...VIDEO_KEYS.backLong,
  ...VIDEO_KEYS.forwardLong,
  ...VIDEO_KEYS.start,
  ...VIDEO_KEYS.digits,
  ...VIDEO_KEYS.previousChapter,
  ...VIDEO_KEYS.nextChapter,
];

export function isHintedKey(
  input: Pick<KeyInput, 'key' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'metaKey'>,
): boolean {
  return HINTED_KEYS.some((chord) => sameChord(chord, input));
}

/** 视频页的按键。页面是当前地点时认领，焦点所在由 `pageOwnsKey` 判断 */
export function useVideoKeys({
  active,
  available,
  root,
  bindings,
  playback,
  chapters,
  tools,
  touch,
  notify,
  openMenu,
  collapse,
  toggleWindow,
  toggleFullscreen,
}: {
  readonly active: boolean;
  readonly available: boolean;
  readonly root: RefObject<HTMLElement | null>;
  readonly bindings: VideoBindings;
  readonly playback: VideoPlayback;
  readonly chapters: VideoChapters;
  readonly tools: VideoTools;
  readonly touch: () => void;
  /** 出按键提示 */
  readonly notify: (message: OsdMessage) => void;
  /** 在画面中央打开右键菜单 */
  readonly openMenu: () => void;
  readonly collapse: () => Promise<void>;
  readonly toggleWindow: () => void;
  readonly toggleFullscreen: () => Promise<void>;
}): void {
  const placeKeys = (input?: KeyInput) => active && !!input && pageOwnsKey(root.current, input.key);
  const connected = (input?: KeyInput) => placeKeys(input) && playback.connected;
  const seekable = (input?: KeyInput) => placeKeys(input) && playback.canSeek;
  const jumpable = (input?: KeyInput) => seekable(input) && chapters.duration > 0;
  /** 当前地点层的命令；认领后先唤出控件，再执行。`HINTED_KEYS` 里的键不唤出 */
  const place = (
    id: string,
    keys: readonly KeyChord[],
    enabled: (input?: KeyInput) => boolean,
    run: (input?: KeyInput) => void,
  ): CommandSpec => ({
    id: `video.${id}`,
    layer: 'place',
    keys,
    enabled,
    run: (input) => {
      if (!input || !isHintedKey(input)) touch();
      run(input);
    },
  });

  useCommand({
    id: 'video.play',
    layer: 'place',
    keys: PLAY_PAUSE_KEYS,
    // 按住空格的自动重复不算，否则每个重复都切换一次播放状态
    enabled: (input) => connected(input) && input?.repeat !== true,
    run: () => {
      touch();
      bindings.toggle();
    },
  });
  const volume = (step: () => void) => () => {
    step();
    notify({ volume: true });
  };
  const seek = (seconds: number, key: MessageKey) => () => {
    chapters.seekBy(seconds);
    notify({ key });
  };
  useCommand(
    place(
      'volumeUp',
      VIDEO_KEYS.volumeUp,
      connected,
      volume(() => bindings.stepVolume(true)),
    ),
  );
  useCommand(
    place(
      'volumeDown',
      VIDEO_KEYS.volumeDown,
      connected,
      volume(() => bindings.stepVolume(false)),
    ),
  );
  useCommand(
    place(
      'mute',
      VIDEO_KEYS.mute,
      connected,
      volume(() => bindings.toggleMute()),
    ),
  );
  useCommand(place('back', VIDEO_KEYS.back, seekable, seek(-VIDEO_SEEK_SECONDS, 'video.back')));
  useCommand(
    place('forward', VIDEO_KEYS.forward, seekable, seek(VIDEO_SEEK_SECONDS, 'video.forward')),
  );
  useCommand(
    place(
      'backLong',
      VIDEO_KEYS.backLong,
      seekable,
      seek(-VIDEO_SEEK_LONG_SECONDS, 'video.backLong'),
    ),
  );
  useCommand(
    place(
      'forwardLong',
      VIDEO_KEYS.forwardLong,
      seekable,
      seek(VIDEO_SEEK_LONG_SECONDS, 'video.forwardLong'),
    ),
  );
  useCommand(
    place('jump', [...VIDEO_KEYS.start, ...VIDEO_KEYS.digits], jumpable, (input) => {
      const digit = input?.key === 'Home' ? 0 : Number(input?.key);
      if (!Number.isInteger(digit)) return;
      chapters.seekTo((chapters.duration * digit) / 10);
      notify(
        digit === 0
          ? { key: 'video.jumpStart' }
          : { key: 'video.osdJump', params: { n: digit * 10 } },
      );
    }),
  );
  useCommand(place('previous', VIDEO_KEYS.previous, connected, () => bindings.previous()));
  useCommand(place('next', VIDEO_KEYS.next, connected, () => bindings.next()));
  const chaptered = (input?: KeyInput) => connected(input) && chapters.list.length > 0;
  useCommand(
    place('previousChapter', VIDEO_KEYS.previousChapter, chaptered, () => chapters.step(-1)),
  );
  useCommand(place('nextChapter', VIDEO_KEYS.nextChapter, chaptered, () => chapters.step(1)));
  const lastFrame = useRef(0);
  const frame = (direction: -1 | 1) => () => {
    const now = performance.now();
    if (now - lastFrame.current < FRAME_REPEAT_MS) return;
    lastFrame.current = now;
    tools.stepFrame(direction);
  };
  const framed = (input?: KeyInput) => seekable(input) && available;
  useCommand(place('frameBack', VIDEO_KEYS.frameBack, framed, frame(-1)));
  useCommand(place('frameForward', VIDEO_KEYS.frameForward, framed, frame(1)));
  useCommand(place('jumpTo', VIDEO_KEYS.jumpTo, seekable, tools.openJump));
  useCommand(place('menu', VIDEO_KEYS.menu, placeKeys, openMenu));
  useCommand(
    place('window', VIDEO_KEYS.window, (input) => placeKeys(input) && available, toggleWindow),
  );
  const subtitles = useAtomValueRawSync(bindings.subtitles.state);
  const locale = useAtomValueRawSync(localeAtom).active;
  const t = useAtomValueRawSync(translateAtom);
  useCommand(
    place(
      'subtitles',
      VIDEO_KEYS.subtitles,
      (input) => placeKeys(input) && (subtitles.sources.length > 0 || subtitles.selected !== null),
      () =>
        void bindings.subtitles
          .toggle()
          .then((source) =>
            notify(
              source
                ? { key: 'subtitles.osdOn', params: { name: subtitleName(source, locale, t) } }
                : { key: 'subtitles.osdOff' },
            ),
          ),
    ),
  );
  // 没有画面可看时与全屏键一样不可用，F11 落到全局命令，只切换窗口的全屏；全窗口中照常认领，以便退出
  useCommand(
    place(
      'fullscreen',
      FULLSCREEN_KEYS,
      () => active && (available || bindings.expanded),
      () => void toggleFullscreen(),
    ),
  );
  useCommand({
    id: 'video.escape',
    layer: 'overlay',
    keys: [{ key: 'Escape' }],
    enabled: () =>
      active &&
      !root.current?.querySelector('[aria-expanded="true"]') &&
      !document.activeElement?.closest('[role="menu"],[role="dialog"]') &&
      !focusOnOtherSurface(root.current),
    run: () => {
      if (bindings.expanded) void collapse();
      else bindings.close();
    },
  });
}
