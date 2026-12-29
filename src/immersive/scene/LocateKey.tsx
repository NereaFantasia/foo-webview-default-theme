import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Target20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { type RefObject, useEffect, useId, useState } from 'react';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { durationVar } from '../../motion/timing.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { keyHint } from '../../nav/commandRegistry.ts';
import { LOCATE_PLAYING_KEYS } from '../../nav/trackTableKeys.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { queueHome, scrollQueueToCurrent } from '../../playback/queue/QueueEarlier.tsx';
import { useFloatKeyStyles } from '../../theme/keyTray.ts';

const useStyles = makeStyles({
  // 右缘对齐列的右缘，下缘离列底一档间距
  slot: {
    position: 'absolute',
    zIndex: 1,
    right: 0,
    bottom: tokens.spacingVerticalL,
    transitionProperty: 'opacity',
    transitionDuration: durationVar('faster'),
    transitionTimingFunction: tokens.curveLinear,
  },
  hidden: { opacity: 0, pointerEvents: 'none' },
});

/** 列底给定位键让出的高，CSS 像素；它离列底另有一档间距 */
export const LOCATE_KEY_SPACE = 44;

interface LocateKeyProps {
  /** 队列或播放历史的滚动容器 */
  readonly scroller: RefObject<HTMLDivElement | null>;
  /** 离开置顶处超过这么远（像素）才出现 */
  readonly slack: number;
  readonly label: string;
}

/**
 * 队列页与播放历史右下角的定位键：列表离开置顶处时出现，点了滚回置顶。键盘做法同表格的定位键：
 * 不进 Tab 次序与无障碍树，焦点在列表里时按 F2。点击后先隐藏，回到置顶处后恢复常规判定
 */
export function LocateKey({ scroller, slack, label }: LocateKeyProps) {
  const classes = useStyles();
  const keys = useFloatKeyStyles();
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const id = useId();
  const [away, setAway] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const judge = () => {
      const next = Math.abs(box.scrollTop - queueHome(box)) > slack;
      setAway(next);
      if (!next) setDismissed(false);
    };
    judge();
    box.addEventListener('scroll', judge, { passive: true });
    return () => box.removeEventListener('scroll', judge);
  }, [scroller, slack]);
  const locate = () => {
    if (scroller.current) scrollQueueToCurrent(scroller.current, !reduced);
  };
  useCommand({
    id: `immersive.list.locate${id}`,
    layer: 'widget',
    keys: LOCATE_PLAYING_KEYS,
    enabled: () => !!scroller.current?.contains(document.activeElement),
    run: locate,
  });
  const open = away && !dismissed;
  return (
    <div
      className={mergeClasses(classes.slot, !open && classes.hidden)}
      data-queue-locate={open ? 'shown' : 'hidden'}
      aria-hidden
    >
      <Tooltip content={label} keys={keyHint(LOCATE_PLAYING_KEYS)} relationship="inaccessible">
        <Button
          className={keys.key}
          appearance="secondary"
          shape="circular"
          icon={<Target20Regular />}
          tabIndex={-1}
          // 按下时不取焦点：焦点留在列表里
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setDismissed(true);
            locate();
          }}
        />
      </Tooltip>
    </div>
  );
}
