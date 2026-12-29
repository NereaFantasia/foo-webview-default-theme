import { Portal, Subtitle2 } from '@fluentui/react-components';
import { Add24Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { playlistsAtom } from '../../playback/playlists.ts';
import { NEW_PLAYLIST_DROP, QUEUE_DROP } from '../../track/drop/dropTarget.ts';
import { fileDropTargetAtom } from '../../track/drop/drops.ts';
import styles from './FileDropHint.module.css';

/** 文件拖在窗口上时，在窗口正中写出此刻松手会加到哪里 */
export function FileDropHint() {
  const t = useAtomValueRawSync(translateAtom);
  const target = useAtomValueRawSync(fileDropTargetAtom);
  const { items } = useAtomValueRawSync(playlistsAtom);
  if (target === null) return null;
  let text = t('drop.toQueue');
  if (target === NEW_PLAYLIST_DROP) text = t('drop.toNew');
  else if (target !== QUEUE_DROP) {
    text = t('drop.toPlaylist', { name: items.find(({ guid }) => guid === target)?.name ?? '' });
  }
  return (
    <Portal>
      <div className={styles.layer} data-file-drop-hint={target}>
        <div className={styles.hint}>
          <Add24Regular />
          <Subtitle2 className={styles.text}>{text}</Subtitle2>
        </div>
      </div>
    </Portal>
  );
}
