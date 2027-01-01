import { ArrowRight12Regular } from '@fluentui/react-icons';
import styles from './VersionChange.module.css';

/** 正在用的版本；有别的版本可换时，后面接着写换成哪一版 */
export function VersionChange({ from, to }: { readonly from: string; readonly to?: string }) {
  return (
    <span className={styles.root}>
      {from}
      {to && (
        <>
          <ArrowRight12Regular aria-hidden />
          <strong>{to}</strong>
        </>
      )}
    </span>
  );
}
