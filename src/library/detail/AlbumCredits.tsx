import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { albumSummary } from '../albumSummary.ts';
import styles from './AlbumCredits.module.css';

interface AlbumCreditsProps {
  /** 按界面语言写好的发行日期，没有时为空串 */
  readonly date: string;
  readonly count: number;
  /** 整张的总时长；不知道时为 null，只写首数 */
  readonly seconds: number | null;
  readonly label?: string | undefined;
  readonly catalog?: string | undefined;
  readonly copyright?: string | null | undefined;
}

/** 专辑页曲目表下面的几行小字，本地与在线专辑页共用，格式照 Apple Music。没有内容的行不出 */
export function AlbumCredits(props: AlbumCreditsProps) {
  const { date, count, seconds, label = '', catalog = '', copyright } = props;
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  // 版权行里多半已有厂牌，没有编号时不重复写一行
  const repeated = !catalog && copyright?.toLowerCase().includes(label.toLowerCase());
  const lines = [
    date,
    albumSummary(count, seconds, t, plural),
    repeated ? '' : [label, catalog].filter(Boolean).join(' '),
    copyright,
  ].filter(Boolean);
  return (
    <div className={styles.credits} data-album-credits>
      {lines.map((line, at) => (
        <div key={at}>{line}</div>
      ))}
    </div>
  );
}
