import { createContext, useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import type { TranslateParams } from '../i18n/translate.ts';
import styles from './VideoOsd.module.css';

/** 按键提示停留多久，毫秒 */
const OSD_MS = 1000;

/** 一条按键提示：文案键，或当前音量。音量要等宿主回报新值，显示时现取 */
export type OsdMessage =
  { readonly key: MessageKey; readonly params?: TranslateParams } | { readonly volume: true };

/**
 * 视频页里出按键提示。给没有别的可见反馈的结果用（音量、跳转的幅度、逐帧、复制成功这类）。
 * 点控制条上的键不出：键自己就有反馈；菜单项点完菜单就收起，照按键出
 */
export const VideoOsdContext = createContext<(message: OsdMessage) => void>(() => {});

/** 最近一条提示与它是否还在显示；同一条再来一次也重新计时 */
export function useVideoOsd() {
  const [message, setMessage] = useState<OsdMessage | null>(null);
  const [serial, setSerial] = useState(0);
  const [shown, setShown] = useState(false);
  const show = useCallback((next: OsdMessage) => {
    setMessage(next);
    setSerial((value) => value + 1);
    setShown(true);
  }, []);
  useEffect(() => {
    if (serial === 0) return;
    const timer = setTimeout(() => setShown(false), OSD_MS);
    return () => clearTimeout(timer);
  }, [serial]);
  return { message, shown, show };
}

/** 画面上方居中的提示；收起时文字留着淡出，读屏不再读它 */
export function VideoOsdView({
  text,
  shown,
  belowTitle,
}: {
  readonly text: string;
  readonly shown: boolean;
  /** 全窗口时让开顶部的标题条 */
  readonly belowTitle: boolean;
}) {
  return (
    <div
      className={styles.osd}
      role="status"
      data-shown={shown || undefined}
      data-below-title={belowTitle || undefined}
      aria-hidden={!shown || undefined}
    >
      {text}
    </div>
  );
}
