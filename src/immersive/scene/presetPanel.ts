import type { FluentIcon } from '@fluentui/react-icons';
import type { MessageKey } from '../../i18n/en.ts';

/** 一组里的一项：对应预设可调项声明里的同名键，滑块旁的读数带上单位 */
export interface PanelItem {
  readonly key: string;
  readonly label: MessageKey;
  readonly unit?: '%' | 'px' | '°';
  /** 从这一项起另成一段 */
  readonly apart?: true;
}

/**
 * 一组可调项：一个标题加几项，项的控件（开关、滑块、单选）由声明的种类决定
 *
 * 编辑面板里一组就是一个内页，标题就是页名，`icon` 画在首层进入它的那一行。`target` 是画面上点了进入这一页的元素，
 * 与元素根上的 `data-edit-target` 对应；没有对应的元素时不给
 */
export interface PanelGroup {
  readonly title: MessageKey;
  readonly icon: FluentIcon;
  readonly items: readonly PanelItem[];
  readonly target?: string;
}
