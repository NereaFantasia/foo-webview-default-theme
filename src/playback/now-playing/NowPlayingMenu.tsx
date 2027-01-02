import { MenuGroupHeader } from '@fluentui/react-components';
import { ArrowCounterclockwise16Regular, Stop16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { ContextMenuPoint } from '../../kit/context-menu/contextMenuGeometry.ts';
import type { ContextMenuBranch } from '../../kit/context-menu/contextMenuItems.ts';
import { ratingsVersionAtom, ratingsKey } from '../../track/trackRatings.ts';
import { TrackContextMenu } from '../../track/TrackContextMenu.tsx';
import { trackDiagnosis } from '../../covers/coverDiagnosis.ts';
import {
  divider,
  GO_TO_ITEMS,
  trackRatingEntries,
  type TrackMenuItem,
} from '../../track/trackMenuEntries.ts';
import { displayTitle } from './nowPlaying.ts';
import { qualityBranch, useQualityMenu } from './qualityMenu.ts';
import { trackKeyOf, playbackKey } from '../playbackContract.ts';
import { playbackCanSeekAtom, playbackConnectedAtom } from '../playerAtoms.ts';
import { nowPlayingMenuAtom, nowPlayingMenuKey } from './nowPlayingMenu.ts';
import {
  chooseSongTransitions,
  songTransitionsAtom,
  songTransitionsBlockTextAtom,
  songTransitionsSupportedAtom,
} from '../song-transition/songTransitions.ts';
import { SLEEP_MINUTES, sleepEndTextAtom, sleepTimerAtom, sleepTimerKey } from '../sleepTimer.ts';
import { useService } from '../../kit/useService.ts';
import { trackActionsKey } from '../../track/trackActions.ts';
import { useOnlineTrackEntries } from '../../track/useOnlineTrackEntries.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

export interface NowPlayingMenuProps {
  readonly at: ContextMenuPoint | null;
  /** 带在浮层根上的属性，界面据此认出焦点在哪个键弹出的浮层里 */
  readonly surfaceAttributes?: Readonly<Record<string, string>>;
  /** 放菜单的界面排在最前面的项（带分隔线）；缺省没有，播放栏与右侧卡不传 */
  readonly extraItems?: readonly TrackMenuItem[];
  readonly onClose: () => void;
}

export function NowPlayingMenu({
  at,
  surfaceAttributes,
  extraItems = [],
  onClose,
}: NowPlayingMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const state = useAtomValueRawSync(nowPlayingMenuAtom);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const canSeek = useAtomValueRawSync(playbackCanSeekAtom);
  useAtomValueRawSync(ratingsVersionAtom);
  const menu = useService(nowPlayingMenuKey);
  const playback = useService(playbackKey);
  const ratings = useService(ratingsKey);
  const trackActions = useService(trackActionsKey);
  const { track, stamp, tree, path, targets, stopAfter } = state;
  const quality = useQualityMenu(track);
  const onlineEntries = useOnlineTrackEntries(track ? [track] : []);
  const sleepTimer = useService(sleepTimerKey);
  const sleep = useAtomValueRawSync(sleepTimerAtom);
  const sleepEnd = useAtomValueRawSync(sleepEndTextAtom);
  const transitionsSupported = useAtomValueRawSync(songTransitionsSupportedAtom);
  const transitions = useAtomValueRawSync(songTransitionsAtom);
  const transitionsBlocked = useAtomValueRawSync(songTransitionsBlockTextAtom);
  useEffect(() => (track ? ratings.watch([track], stamp) : undefined), [track, stamp, ratings]);
  if (!track) return null;
  const report = (action: Promise<boolean>) => void menu.report(action);
  const transitionsItem: TrackMenuItem = {
    kind: 'command',
    id: 'song-transitions',
    label: t('songTransitions.title'),
    check: 'checkbox',
    checked: transitions,
    reason: transitionsBlocked || undefined,
    onSelect: () => chooseSongTransitions(store, !transitions),
  };
  // 停止的几种方式收在一起，生效中的写在右侧
  const stopping: ContextMenuBranch = {
    kind: 'submenu',
    id: 'stop-menu',
    label: t('context.stopMenu'),
    icon: <Stop16Regular />,
    detail: [stopAfter && t('context.stopAfterOn'), sleepEnd].filter(Boolean).join(FACT_GAP),
    items: [
      {
        kind: 'command',
        id: 'stop',
        label: t('context.stop'),
        icon: <Stop16Regular />,
        onSelect: () => void playback.stop(),
      },
      {
        kind: 'command',
        id: 'stop-after',
        label: t('context.stopAfter'),
        check: 'checkbox',
        checked: stopAfter === true,
        disabled: stopAfter === null,
        onSelect: () => void menu.setStopAfter(stopAfter !== true),
      },
      divider('sleep-divider'),
      {
        kind: 'status',
        id: 'sleep-title',
        label: t('sleepTimer.title'),
        view: <MenuGroupHeader>{t('sleepTimer.title')}</MenuGroupHeader>,
      },
      ...[null, ...SLEEP_MINUTES].map((minutes) => ({
        kind: 'command' as const,
        id: `sleep-${minutes ?? 'off'}`,
        label: minutes === null ? t('sleepTimer.off') : t('span.minutes', { count: minutes }),
        check: 'radio' as const,
        checked: (sleep?.minutes ?? null) === minutes,
        onSelect: () => sleepTimer.set(minutes),
      })),
    ],
  };
  return (
    <TrackContextMenu
      at={at}
      targetKey={trackKeyOf(track)}
      isCurrent={() => menu.isCurrent(track)}
      objects={{ paths: [track.path], titles: [displayTitle(track)] }}
      title={displayTitle(track)}
      subtitle={[t('player.nowPlaying'), track.artist].filter(Boolean).join(FACT_GAP)}
      surfaceAttributes={{ 'data-now-playing-menu': true, ...surfaceAttributes }}
      groups={{
        lead: extraItems,
        play: [
          {
            action: 'play',
            label: t('context.restart'),
            icon: <ArrowCounterclockwise16Regular />,
            disabled: !canSeek,
          },
          'play-next',
          'enqueue',
          'play-mv',
          'create-station',
        ],
        keep: [...onlineEntries, 'send-to', 'rating'],
        playing: [
          ...(quality ? [qualityBranch(quality, t)] : []),
          ...(transitionsSupported ? [transitionsItem] : []),
          stopping,
        ],
        goTo: GO_TO_ITEMS,
      }}
      usable={connected}
      targets={targets}
      handlers={{
        play: () => void menu.restart(),
        next: () => report(trackActions.queuePaths([path], true)),
        enqueue: () => report(trackActions.queuePaths([path], false)),
        sendToNew: () => report(trackActions.sendPathsToNew([path], displayTitle(track))),
        sendTo: (target) => report(trackActions.sendPathsTo([path], target)),
      }}
      anchor={track}
      diagnose={() => trackDiagnosis(track)}
      rating={trackRatingEntries(
        t,
        ratings.ratingOf(track, stamp),
        (value) => void ratings.setRating(track, value),
        !ratings.canRate(track),
      )}
      tree={tree}
      runCommand={(node) => void menu.run(node)}
      retryTree={() => void menu.retry()}
      onClose={onClose}
    />
  );
}
