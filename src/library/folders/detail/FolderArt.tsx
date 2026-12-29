import { Folder48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { LibraryTrack } from 'foo-webview-sdk';
import { trackPathOf } from '../../../host/libraryContract.ts';
import { foldersCoversVersionAtom } from './foldersCovers.ts';
import { useCoverLoad } from '../../../covers/useCoverLoad.ts';
import styles from './FolderArt.module.css';
import { FadeImage } from '../../../kit/FadeImage.tsx';
import { useService } from '../../../kit/useService.ts';
import { foldersKey } from '../foldersServices.ts';

function FolderImage({ path, size }: { readonly path: string; readonly size: number }) {
  const folders = useService(foldersKey);
  useAtomValueRawSync(foldersCoversVersionAtom);
  const cover = folders.covers.coverOf(path, size);
  const image = useCoverLoad(cover?.url ?? '', cover?.previous ?? '', {
    acquire: () => folders.covers.acquire(path),
    settle: (outcome) => folders.covers.settle(path, outcome),
    wait: (retry) => folders.covers.wait(retry),
  });
  return image.src ? (
    <FadeImage
      steady
      src={image.src}
      alt=""
      draggable={false}
      onLoad={image.onLoad}
      onError={image.onError}
    />
  ) : (
    <Folder48Regular />
  );
}
export function FolderArt({
  track,
  size,
  side = size,
}: {
  readonly track: LibraryTrack | undefined;
  /** 取封面用的边长，像素 */
  readonly size: number;
  /** 画出来的边长，缺省与 `size` 相同 */
  readonly side?: number | string;
}) {
  const path = track ? trackPathOf(track) : '';
  return (
    <span className={styles.root} style={{ width: side, height: side }} aria-hidden>
      {path ? <FolderImage key={path} path={path} size={size} /> : <Folder48Regular />}
    </span>
  );
}
