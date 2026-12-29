import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import type { TableRowItem, TableTrack } from '../../table/tableItems.ts';
import {
  PatternDialog,
  usePatternPreview,
  type PatternPreviewView,
} from '../../track/PatternDialog.tsx';
import { trackDisplayTitle } from '../../track/trackDisplayTitle.ts';
import { playcountMissingAtom } from '../playStats.ts';
import { songsKey } from './songsServices.ts';

/** 示例列几首 */
const SAMPLE_SIZE = 5;

/**
 * 编辑歌曲页的排序串：示例是页面上的前几首与这个串对它们求出的值。保存后按这个串排，方向不变；
 * 串交给宿主排，接上同一条稳定化的尾缀
 */
export function SongsPatternDialog({
  initial,
  items,
  onClosed,
}: {
  readonly initial: string;
  /** 页面此刻的行；打开时取前几首作示例 */
  readonly items: readonly TableRowItem[];
  readonly onClosed: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const songs = useService(songsKey);
  const playcountMissing = useAtomValueRawSync(playcountMissingAtom);
  const [pattern, setPattern] = useState(initial);
  const [sample] = useState<readonly TableTrack[]>(() =>
    items.flatMap((item) => (item.track ? [item.track] : [])).slice(0, SAMPLE_SIZE),
  );
  const empty = pattern.trim() === '';
  const run = useCallback((value: string) => songs.previewPattern(value, sample), [songs, sample]);
  const result = usePatternPreview(empty ? null : pattern, 0, run);
  const preview: PatternPreviewView = empty
    ? null
    : result === null || result === 'loading'
      ? 'loading'
      : result.status === 'ready'
        ? sample.map((track, at) => ({
            key: track.handle,
            name: trackDisplayTitle(track),
            value: result.values[at] || '—',
          }))
        : result.status;

  return (
    <PatternDialog
      kind="songs-sort"
      title={t('songs.patternTitle')}
      fields={[
        {
          label: t('songs.patternLabel'),
          placeholder: '[%date%]',
          value: pattern,
          invalid: preview === 'invalid',
          minRows: 1,
          maxRows: 3,
          onChange: setPattern,
        },
      ]}
      preview={preview}
      playcountMissing={playcountMissing}
      save={{
        label: t('songs.patternSave'),
        enabled: !empty && preview !== 'invalid' && preview !== 'loading',
        run() {
          songs.prefs.setPattern(pattern);
          return Promise.resolve(true);
        },
      }}
      onClosed={onClosed}
    />
  );
}
