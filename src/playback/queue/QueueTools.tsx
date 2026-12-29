import {
  Button,
  makeStyles,
  MenuItem,
  MenuList,
  MenuTrigger,
  mergeClasses,
  ToggleButton,
} from '@fluentui/react-components';
import { History20Regular, MoreHorizontal20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { briefNoticeAtom } from '../../kit/briefNotice.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { Menu } from '../../motion/Surfaces.tsx';
import { ENABLED_CONTROL, useViewControlStyles } from '../../theme/controlStyles.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { useCreateStation } from '../../track/useCreateStation.ts';
import { onlineTracksAtom } from '../onlineTracks.ts';
import { trackSeed } from '../radioSeed.ts';
import { InfinityIcon } from './QueueAutoplay.tsx';
import { queueKey } from './queueServices.ts';
import { upListAtom } from './upNext.ts';
import { useAutoplay } from './useAutoplay.ts';

const useStyles = makeStyles({
  on: { '@media (forced-colors: none)': { [ENABLED_CONTROL]: { color: 'var(--accent)' } } },
});

/**
 * 对整个队列的命令，一项都没有时为 null。「创建电台」以正在播放的这一首为种子，与「恢复原队列」何时出现见
 * `useCreateStation`。只有正在播放的是播放序列时才能清空接下来的曲目：队列页不改用户自己的播放列表
 */
function useQueueMore() {
  const { deps } = useService(queueKey);
  const track = useAtomValueRawSync(deps.current);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const { list } = useAtomValueRawSync(upListAtom);
  const station = useCreateStation(trackSeed(track, online));
  const clearable = list?.name === deps.libraryList;
  return station || clearable ? { station, clearable } : null;
}

function QueueMoreItems({ station, clearable }: NonNullable<ReturnType<typeof useQueueMore>>) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const { actions } = useService(queueKey);
  const { total, whole, refreshing } = useAtomValueRawSync(upListAtom);
  const ahead = whole && whole.playing !== null ? total - 1 : total;
  const clear = async () => {
    if (!(await actions.clearUpNext())) store.set(briefNoticeAtom, { text: 'queue.commandFailed' });
  };
  return (
    <MenuList>
      {station && (
        <ReasonTooltip reason={station.reason ?? undefined}>
          <MenuItem disabled={station.reason !== null} onClick={() => void station.run()}>
            {t('home.createStation')}
          </MenuItem>
        </ReasonTooltip>
      )}
      {station?.restore && <MenuItem onClick={station.restore}>{t('home.radioReturn')}</MenuItem>}
      {clearable && (
        <MenuItem disabled={refreshing || ahead === 0} onClick={() => void clear()}>
          {t('queue.clearUpNext')}
        </MenuItem>
      )}
    </MenuList>
  );
}

/** 「自动播放」开关的图标键；没有平台能取相似歌曲时不出 */
export function AutoplayKey({ className }: { readonly className: string }) {
  const t = useAtomValueRawSync(translateAtom);
  const autoplay = useAutoplay();
  const classes = useStyles();
  if (!autoplay) return null;
  const label = t('queue.autoplay');
  return (
    <Tooltip
      content={
        autoplay.reason ? (
          <>
            {label}
            <br />
            {autoplay.reason}
          </>
        ) : (
          label
        )
      }
      relationship="inaccessible"
    >
      <ToggleButton
        appearance="subtle"
        shape="circular"
        className={mergeClasses(className, autoplay.enabled && classes.on)}
        icon={<InfinityIcon />}
        checked={autoplay.enabled}
        disabledFocusable={autoplay.inRadio}
        aria-label={label}
        aria-description={autoplay.reason ?? undefined}
        onClick={autoplay.toggle}
      />
    </Tooltip>
  );
}

/** 「更多」键与它的菜单，没有可用的命令时不出。`surface` 是写在菜单面上的标记 */
export function QueueMoreKey({
  className,
  surface,
}: {
  readonly className: string;
  readonly surface?: Readonly<Record<`data-${string}`, string>>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const more = useQueueMore();
  if (!more) return null;
  return (
    <Menu origin="trigger">
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            shape="circular"
            className={className}
            icon={<MoreHorizontal20Regular />}
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface {...surface}>
        <QueueMoreItems {...more} />
      </MenuSurface>
    </Menu>
  );
}

/** 写在右侧卡弹出的菜单上：指针在菜单里时，后退、前进仍归右侧卡 */
const RIGHT_CARD_SURFACE = { 'data-right-card-surface': '' };

/**
 * 右侧卡队列页顶上的键，由使用方排成两端对齐的一行：左边是播放历史，右边一块托盘放「自动播放」与其余命令。
 * 两个键各自可能不出，都不出时也没有托盘
 */
export function QueueTools({ onHistory }: { onHistory(): void }) {
  const t = useAtomValueRawSync(translateAtom);
  const autoplay = useAutoplay() !== null;
  const more = useQueueMore() !== null;
  const controls = useViewControlStyles();
  const keys = useNavKeyStyles();
  const round = mergeClasses(controls.icon, keys.round);
  const key = autoplay && more ? mergeClasses(controls.icon, keys.key) : round;
  return (
    <>
      <NavKeyTray round>
        <Tooltip content={t('queue.review.title')} relationship="label">
          <Button
            appearance="subtle"
            shape="circular"
            className={round}
            icon={<History20Regular />}
            onClick={onHistory}
            data-queue-history-key
          />
        </Tooltip>
      </NavKeyTray>
      {(autoplay || more) && (
        <NavKeyTray round={!(autoplay && more)}>
          <AutoplayKey className={key} />
          <QueueMoreKey className={key} surface={RIGHT_CARD_SURFACE} />
        </NavKeyTray>
      )}
    </>
  );
}
