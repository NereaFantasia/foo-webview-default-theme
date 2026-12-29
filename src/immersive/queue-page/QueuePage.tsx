import { useAtomValueRawSync } from 'jotai/react';
import { useRef } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { QueueList } from '../../playback/queue/QueueList.tsx';
import { QueueStatusMarksContext } from '../../playback/queue/QueueRow.tsx';
import { CARD_VARIABLES } from '../scene/cardVariables.ts';
import { CardColumn } from '../scene/CardColumn.tsx';
import { LOCATE_KEY_SPACE, LocateKey } from '../scene/LocateKey.tsx';
import { useSceneFrame } from '../scene/sceneContext.ts';
import { QueueHeadKeys } from './QueueHeadKeys.tsx';

/** 队列行基准高度（像素）；沉浸视图适配大封面规格 */
export const QUEUE_PAGE_ROW_HEIGHT = 56;

interface QueuePageProps {
  /** 侧栏列上沿位置与总高度（像素），与封面列整组对齐 */
  readonly top: number;
  readonly height: number;
}

/**
 * 队列列表在沉浸视图里的外观：与播放历史共用的部分取 `scene/cardVariables.ts`（平铺的行、封面、状态底、粘住的节头、上下两端
 * 逐行淡出），这里补队列自己的：「已加入队列」节头的字号与高度，来源缩略图的大小；「前面的曲目」的下内边距取渐隐带高，
 * 置顶时第一个节头落在渐隐带下面；末尾的开关停在定位键上面。
 * 变量清单与缺省值见队列行、队列列表与「接下来」的样式
 */
const QUEUE_VARIABLES = {
  ...CARD_VARIABLES,
  '--queue-earlier-pad': 'var(--queue-fade)',
  '--queue-foot-space': `calc(${LOCATE_KEY_SPACE}px + var(--spacingVerticalL))`,
  '--queue-head-size': 'var(--fontSizeBase300)',
  '--queue-head-height': '48px',
  '--queue-head-gap': 'var(--spacingVerticalXXS)',
  '--queue-section-gap': 'var(--spacingVerticalM)',
  '--queue-up-thumb': '48px',
} as const;

/**
 * 沉浸视图队列侧栏页
 *
 * 列内呈现手动队列与接下来播放两段，各自一个节头加一串行；支持向上滚动浏览前序曲目（平时隐藏）；
 * 「接下来」的节头右侧是「自动播放」与「更多」两个键；列表离开置顶处时右下角出现定位键；撤销重做用列表底部的提示与快捷键；
 * 当前播放曲目由主视图封面列展示，播放历史划归历史专页；底层列表交互由 QueueList 驱动
 */
export function QueuePage({ top, height }: QueuePageProps) {
  const t = useAtomValueRawSync(translateAtom);
  const scroller = useRef<HTMLDivElement>(null);
  // 藏在迷你播放器后面时让出读取窗口：迷你播放器里另有一个队列列表
  const { visible } = useSceneFrame();
  return (
    <CardColumn
      element="queue"
      top={top}
      height={height}
      fade={QUEUE_PAGE_ROW_HEIGHT}
      scrollerRef={scroller}
      toolbar={
        <LocateKey
          scroller={scroller}
          slack={QUEUE_PAGE_ROW_HEIGHT}
          label={t('queue.locateCurrent')}
        />
      }
    >
      <QueueStatusMarksContext value>
        <QueueList
          rowHeight={QUEUE_PAGE_ROW_HEIGHT}
          variables={QUEUE_VARIABLES}
          active={visible}
          headTools={<QueueHeadKeys />}
        />
      </QueueStatusMarksContext>
    </CardColumn>
  );
}
