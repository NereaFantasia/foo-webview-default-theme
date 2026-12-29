import { useAtomValueRawSync } from 'jotai/react';
import { createContext, useContext, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import styles from './InfoCopy.module.css';

/** 写剪贴板并提示结果，由页面提供；没有提供时各项数据只显示，不能点 */
export const InfoCopyContext = createContext<((text: string) => void) | null>(null);

/** 数值里与数字等宽的减号换成连字符，粘贴到别处仍是可识别的负数 */
export const plainNumber = (text: string) => text.replace(/^−(?=\d)/, '-');

/** 单击即复制的一项数据。`text` 是复制的内容，可以比显示的完整 */
export function InfoCopy({
  text,
  pill = false,
  children,
}: {
  readonly text: string;
  /** 画成胶囊，用于一个字段的多个值 */
  readonly pill?: boolean;
  readonly children: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const copy = useContext(InfoCopyContext);
  if (!copy || !text) return children;
  return (
    <button
      type="button"
      className={styles.copy}
      data-press="off"
      data-info-copy
      data-pill={pill || undefined}
      aria-description={t('trackInfo.copy')}
      onClick={() => copy(text)}
    >
      {children}
    </button>
  );
}
