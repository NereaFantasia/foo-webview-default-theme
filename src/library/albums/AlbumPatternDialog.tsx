import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useCallback, useEffect, useState } from 'react';
import { albumKeyOf, type Album } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { SortGroup } from '../../kit/SortMenu.tsx';
import type { Store } from '../../kit/store.ts';
import { useService } from '../../kit/useService.ts';
import {
  PatternDialog,
  usePatternPreview,
  type PatternPreviewView,
} from '../../track/PatternDialog.tsx';
import { albumListKey, albumListOrdersAtom } from '../album-list/albumList.ts';
import type { ListSortField } from '../album-list/listSort.ts';
import { albumPatternsAtom, patternUsable, type PatternKind } from '../albumPatterns.ts';
import { albumsAtom } from '../albums.ts';
import { albumsKey } from '../albumServices.ts';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { playcountMissingAtom } from '../playStats.ts';
import { albumSectionsAtom } from './albumBrowse.ts';
import { browserPrefsAtom } from './browserPrefs.ts';

/** 打开着哪一种串的对话框；专辑页的排序菜单与视图面板设它，`AlbumPatternDialogHost` 按它挂对话框 */
export const patternDialogAtom = atom<PatternKind | null>(null);

/** 示例列几张专辑 */
const SAMPLE_SIZE = 5;

const TEXT = {
  sort: {
    title: 'album.patternSortTitle',
    label: 'album.patternSortLabel',
    placeholder: '[%date%]',
  },
  section: {
    title: 'album.patternSectionTitle',
    label: 'album.patternSectionLabel',
    placeholder: '[%genre%]',
  },
} as const;

/** 页面上按此刻的次序排在最前的几张专辑；分节还没排定时取专辑清单的前几张 */
function sampleOf(store: Store): readonly Album[] {
  const shown =
    store.get(browserPrefsAtom).form === 'list'
      ? store
          .get(albumListOrdersAtom)
          .sections.flatMap((section) => section.albums.map((entry) => entry.album))
      : store.get(albumSectionsAtom).flatMap((section) => section.albums);
  const seen = new Set<string>();
  return (shown.length > 0 ? shown : store.get(albumsAtom).albums)
    .filter((album) => {
      const key = albumKeyOf(album);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, SAMPLE_SIZE);
}

/**
 * 排序菜单里的「自定义字符串」：排序串能用时与其他字段一样切换，不能用时打开对话框、排序先不变；
 * 当前就是这一档时，菜单里另给一条编辑排序串的命令
 */
export function useCustomSortField(
  current: ListSortField,
  setField: (field: ListSortField) => void,
): {
  readonly onField: (field: ListSortField) => void;
  readonly command: SortGroup<ListSortField>['command'];
} {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const usable = patternUsable(useAtomValueRawSync(albumPatternsAtom).sort);
  const open = () => store.set(patternDialogAtom, 'sort');
  return {
    onField: (field) => (field === 'custom' && !usable ? open() : setField(field)),
    command: current === 'custom' ? { label: t('album.patternEditSort'), run: open } : undefined,
  };
}

/** 专辑页挂一个；关掉后卸载，下次打开重新取当前的串与示例专辑 */
export function AlbumPatternDialogHost() {
  const kind = useAtomValueRawSync(patternDialogAtom);
  const store = useStore();
  if (kind === null) return null;
  return (
    <AlbumPatternDialog key={kind} kind={kind} onClose={() => store.set(patternDialogAtom, null)} />
  );
}

/**
 * 编辑排序串或分节串：示例列出页面上最前的几张专辑与这个串对它们首曲求出的值。
 * 保存后切到「自定义字符串」这一档；写入 config 失败时新串仍生效，对话框留着，可以再保存一次
 */
function AlbumPatternDialog({
  kind,
  onClose,
}: {
  readonly kind: PatternKind;
  readonly onClose: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const albums = useService(albumsKey);
  const albumList = useService(albumListKey);
  const library = useAtomValueRawSync(libraryTracksAtom);
  const playcountMissing = useAtomValueRawSync(playcountMissingAtom);
  const text = TEXT[kind];
  const [pattern, setPattern] = useState(() => store.get(albumPatternsAtom)[kind].pattern);
  const [sample] = useState(() => sampleOf(store));

  // 示例要首曲，整库副本在对话框开着时一直登记着
  useEffect(() => albumList.tracks.want(), [albumList]);
  const empty = pattern.trim() === '';
  const run = useCallback(
    (value: string) => albumList.patterns.preview(value, sample),
    [albumList, sample],
  );
  const result = usePatternPreview(
    empty ? null : pattern,
    library.status === 'ready' ? library.generation : null,
    run,
  );
  const blank = kind === 'section' ? t('album.unknownSection') : '—';
  const preview: PatternPreviewView = empty
    ? null
    : library.status === 'failed'
      ? 'failed'
      : result === null || result === 'loading'
        ? 'loading'
        : result.status === 'ready'
          ? sample.map((album, at) => ({
              key: albumKeyOf(album),
              name: album.name,
              value: result.values[at] || blank,
            }))
          : result.status;
  const invalid = preview === 'invalid';

  return (
    <PatternDialog
      kind={kind}
      title={t(text.title)}
      fields={[
        {
          label: t(text.label),
          placeholder: text.placeholder,
          value: pattern,
          invalid,
          minRows: 1,
          maxRows: 3,
          onChange: setPattern,
        },
      ]}
      preview={preview}
      playcountMissing={playcountMissing}
      save={{
        label: t('album.patternSave'),
        enabled: !empty && !invalid && preview !== 'loading',
        failure: t('album.patternSaveFailed'),
        async run() {
          const saved = await albumList.patterns.set(kind, pattern);
          if (kind === 'section') albums.prefs.setDimension('custom');
          else if (store.get(browserPrefsAtom).form === 'list') albumList.prefs.setField('custom');
          else albums.prefs.setWallField('custom');
          return saved;
        },
      }}
      onClosed={onClose}
    />
  );
}
