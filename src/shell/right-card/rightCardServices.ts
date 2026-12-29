import type { Track } from 'foo-webview-sdk';
import type { Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { HistoryStack } from '../../nav/historyStack.ts';
import type { StackHistoryService } from '../../nav/navHistory.ts';
import { startCardRecall, type CardRecall } from './cardRecall.ts';
import {
  startRightCard,
  type RightCardLocation,
  type RightCardService,
  type RightCardTransition,
} from './rightCard.ts';

/** 右侧卡从别的业务借的几样，由装配处交进来；右侧卡自己不去 import 那些业务 */
export interface RightCardServicesDeps {
  /** 窗口够宽（≥ 1008），卡停靠在内容卡右边 */
  readonly wide: Atom<boolean>;
  readonly stopped: Atom<boolean>;
  readonly current: Atom<Track | null>;
  /** 主视图的历史：从卡里打开的页面后退、前进时，卡的开合随之还原 */
  readonly main: Pick<StackHistoryService, 'registerSnapshot'>;
  /** 刷新前导出的换页历史 */
  readonly initial?: HistoryStack<RightCardLocation, RightCardTransition>;
}

export interface RightCardServices {
  readonly card: RightCardService;
  readonly recall: CardRecall;
  readonly deps: RightCardServicesDeps;
  dispose(): void;
}

export function startRightCardServices(
  store: Store,
  deps: RightCardServicesDeps,
): RightCardServices {
  const card = startRightCard(store, { wide: deps.wide, initial: deps.initial });
  const recall = startCardRecall(store, card, deps.main);
  return {
    card,
    recall,
    deps,
    dispose() {
      recall.dispose();
      card.dispose();
    },
  };
}

export const rightCardKey = serviceKey<RightCardServices>('rightCard');
