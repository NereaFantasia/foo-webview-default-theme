import { useStore } from 'jotai/react';
import { useEffect, useRef } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { onlineTracksAtom } from '../../playback/onlineTracks.ts';
import type { QueueMenuProps } from '../../playback/queue/QueueMenu.tsx';
import { queueRowCommands } from '../../playback/queue/queueRowCommands.ts';
import { queueKey } from '../../playback/queue/queueServices.ts';
import { queueViewAtom } from '../../playback/queue/queueState.ts';
import { upListAtom } from '../../playback/queue/upNext.ts';
import { displayOf } from '../../track/displayTrack.ts';
import { openMiniQueueMenu } from './miniMenu.ts';
import { useMiniTrackEntries } from './useMiniTrackEntries.ts';

/** 队列行的菜单，由宿主弹出：小窗放不下画在页面里的那一份。不放评分、属性与宿主的更多命令 */
export function MiniQueueMenu(props: QueueMenuProps) {
  const { target } = props;
  const store = useStore();
  const services = useService(queueKey);
  const kind = target?.anchor.kind;
  const entries = useMiniTrackEntries(
    target?.rows.map((row) => row.track) ?? [],
    // 插播队列与播放历史里的行可能来自别的列表
    kind !== 'queued' && kind !== 'review',
  );
  const latest = useRef({ ...props, entries });
  latest.current = { ...props, entries };
  useEffect(() => {
    if (!target) return;
    const t = store.get(translateAtom);
    const online = store.get(onlineTracksAtom);
    const { perform, onPlay } = latest.current;
    const commands = queueRowCommands({
      target,
      tracks: target.rows.map((row) => displayOf(row.track, online, t).track),
      services,
      upNext: store.get(upListAtom),
      head: store.get(queueViewAtom).entries[0]?.key ?? null,
      perform,
      onPlay,
    });
    const deps = {
      commands,
      // 菜单开着时行可能已经被移除或换了内容，核对过才执行
      run: (command: () => void) => {
        if (latest.current.isCurrent()) command();
      },
      track: latest.current.entries(),
    };
    // 菜单的图标要同步渲染一遍才取得到，在副作用里做不了，所以推迟到它结束之后
    void Promise.resolve()
      .then(() => openMiniQueueMenu(store, deps, target.at))
      .then(() => {
        // 菜单开着时又在另一行按了右键，此时的目标已是新的一行
        if (latest.current.target === target) latest.current.onClose();
      });
  }, [target, store, services]);
  return null;
}
