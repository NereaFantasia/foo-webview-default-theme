import { Portal } from '@fluentui/react-components';
import { Activity, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { miniWindowAtom, miniWindowKey } from '../host/miniWindow.ts';
import { translateAtom } from '../i18n/locale.ts';
import { PageNotice } from '../kit/PageNotice.tsx';
import { useFullWindowHold } from '../kit/useFullWindowHold.ts';
import { useService } from '../kit/useService.ts';
import { miniTransition } from '../motion/miniTransition.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { commandsKey, type CommandSpec } from '../nav/commandRegistry.ts';
import { mainHistoryAtom } from '../nav/navHistory.ts';
import { startReservedKeys } from '../nav/reservedKeys.ts';
import { CommandsContext, useCommand } from '../nav/useCommand.ts';
import { MiniPlayer } from '../shell/miniplayer/MiniPlayer.tsx';
import styles from './WindowRoot.module.css';

/**
 * 整个窗口：完整界面，或迷你播放器
 *
 * 停在迷你态时完整界面停止运行。沉浸视图开着时例外：重建它要重新创建渲染器与歌词，恢复时会闪，所以只藏起，
 * 取数与动画由它自己按 `visible` 停下
 */
export function WindowRoot({ children }: { readonly children: ReactNode }) {
  const state = useAtomValueRawSync(miniWindowAtom);
  const mini = useService(miniWindowKey);
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const commands = useService(commandsKey);
  // 登记处里的按键告知宿主：页面有焦点时留给主题，不被 foobar2000 里绑定过同一个键的命令抢先
  useEffect(() => startReservedKeys(store, commands), [store, commands]);
  const { phase, canvas } = state;
  const immersive = useAtomValueRawSync(mainHistoryAtom).place.id === 'nowPlaying';
  const hold = useFullWindowHold(immersive);
  // 藏起的完整界面仍登记着命令，迷你态里不让它们认领按键
  const fullCommands = useMemo(
    () => ({
      list: () => commands.list(),
      register: (spec: CommandSpec) =>
        commands.register({
          ...spec,
          enabled: (input) => !store.get(miniWindowAtom).active && (spec.enabled?.(input) ?? true),
        }),
    }),
    [commands, store],
  );
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const frame = useRef<HTMLDivElement>(null);
  // 进出迷你播放器时完整界面后退、回位；到位后撤掉，不留变换
  const moving = canvas !== null && (phase === 'entering' || phase === 'leaving') ? phase : null;
  useLayoutEffect(() => {
    if (!moving) return;
    const { keyframes, options } = miniTransition(moving === 'entering', reduced).window;
    const animation = frame.current?.animate(keyframes, options);
    return () => animation?.cancel();
  }, [moving, reduced]);
  const previousFocus = useRef<HTMLElement | null>(null);
  const wasMini = useRef(state.active);
  useEffect(() => {
    if (wasMini.current && !state.active && previousFocus.current?.isConnected)
      previousFocus.current.focus({ preventScroll: true });
    wasMini.current = state.active;
  }, [state.active]);
  useCommand({
    id: 'mini.suspend-navigation',
    layer: 'overlay',
    keys: [{ key: 'F11' }, { key: 'ArrowLeft', alt: true }, { key: 'ArrowRight', alt: true }],
    buttons: [3, 4],
    enabled: () => state.active,
    run: () => {},
  });
  return (
    <>
      <Activity mode={!hold.hidden || immersive ? 'visible' : 'hidden'}>
        <div
          ref={frame}
          className={styles['full-window']}
          style={hold.size ?? undefined}
          inert={hold.hidden}
          data-full-window
          data-frozen={hold.size ? true : undefined}
          data-hidden={hold.hidden || undefined}
          onFocusCapture={(event) => {
            previousFocus.current = event.target;
          }}
        >
          <CommandsContext value={fullCommands}>{children}</CommandsContext>
        </div>
      </Activity>
      {(state.active || state.failure) && (
        // 沉浸视图挂在窗口顶层，迷你播放器要挂得比它晚，才盖在它上面
        <Portal>
          {state.active && <MiniPlayer />}
          {state.failure && (
            <div className={styles.failure}>
              <PageNotice
                intent="error"
                action={
                  state.active
                    ? {
                        label: t('mini.restore'),
                        run: () => void mini.leave(),
                        disabled: state.busy,
                      }
                    : undefined
                }
                onDismiss={mini.dismissFailure}
              >
                {t(`mini.failure.${state.failure}`)}
              </PageNotice>
            </div>
          )}
        </Portal>
      )}
    </>
  );
}
