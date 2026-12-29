import { atom } from 'jotai/vanilla';
import type { MessageKey } from '../i18n/en.ts';

export interface BriefNotice {
  readonly text: MessageKey;
  readonly action?: { readonly label: MessageKey; run(): void };
}

/**
 * 停留几秒就自己收起的提示，显示为窗口右下角的通知，后来的顶掉先前的。需要一直留在页面上的状态与失败用
 * `PageNotice`
 */
export const briefNoticeAtom = atom<BriefNotice | null>(null);
