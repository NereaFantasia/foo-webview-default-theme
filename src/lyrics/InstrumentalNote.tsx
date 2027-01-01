import { MicOff24Regular, MicOff32Regular, MicOff48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import styles from './InstrumentalNote.module.css';

const ICONS = { 24: MicOff24Regular, 32: MicOff32Regular, 48: MicOff48Regular } as const;

/**
 * 歌词区里标明这一首是纯音乐，图标与列表中的 `InstrumentalMark` 相同。图标下面写出文字：
 * 单独一枚容易理解为麦克风已关闭
 */
export function InstrumentalNote({ size }: { readonly size: keyof typeof ICONS }) {
  const t = useAtomValueRawSync(translateAtom);
  const Icon = ICONS[size];
  return (
    <p role="status" className={styles.note} data-instrumental-note data-size={size}>
      <Icon aria-hidden />
      {t('song.instrumental')}
    </p>
  );
}
