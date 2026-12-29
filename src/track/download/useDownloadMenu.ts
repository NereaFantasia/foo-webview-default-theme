import { ArrowDownload16Regular, FolderOpen16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { createElement } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { ContextMenuCommand } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import type { MusicRef, MusicTrack } from '../../server/musicObjects.ts';
import { canDownloadAtom } from './prefs.ts';
import { downloadedPathsAtom, downloadsKey } from './service.ts';
import { sourceMark } from './tags.ts';

/**
 * 在线曲目菜单里的下载项：只有一首且已下载时是「打开所在文件夹」，否则「下载」其中还没下载的；
 * 没有可下载的时不出。`item` 是曲目的展示信息，还没取到时为 null
 */
export function useDownloadMenu(): (
  targets: readonly { readonly ref: MusicRef; readonly item: MusicTrack | null }[],
) => ContextMenuCommand[] {
  const t = useAtomValueRawSync(translateAtom);
  const downloads = useService(downloadsKey);
  const canDownload = useAtomValueRawSync(canDownloadAtom);
  const saved = useAtomValueRawSync(downloadedPathsAtom);
  return (targets) => {
    const [only] = targets;
    const path = only && targets.length === 1 ? saved.get(sourceMark(only.ref)) : undefined;
    if (path)
      return [
        {
          kind: 'command',
          id: 'reveal',
          label: t('download.reveal'),
          icon: createElement(FolderOpen16Regular),
          onSelect: () => void downloads.reveal(path),
        },
      ];
    const tracks = targets.flatMap(({ ref, item }) =>
      item && canDownload(ref) && !saved.has(sourceMark(ref)) ? [item] : [],
    );
    if (!tracks.length) return [];
    return [
      {
        kind: 'command',
        id: 'download',
        label: t('download.action'),
        icon: createElement(ArrowDownload16Regular),
        onSelect: () => void downloads.download(tracks),
      },
    ];
  };
}
