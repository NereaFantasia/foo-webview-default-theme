import { Field, Radio, RadioGroup } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useEffect, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { defineLocalPref, storedRecord } from '../kit/localPref.ts';
import { useService } from '../kit/useService.ts';
import {
  PatternDialog,
  usePatternPreview,
  type PatternPreviewView,
} from '../track/PatternDialog.tsx';
import type { PatternPreview } from '../track/patternPreview.ts';
import { trackDisplayTitle } from '../track/trackDisplayTitle.ts';
import type { PlaylistPatternKind } from './playlistListMenu.ts';
import { playlistPageKey, type PatternTrack } from './playlistPageServices.ts';

/** 示例列几首 */
const SAMPLE_SIZE = 5;
const NO_TRACKS: readonly PatternTrack[] = [];

interface SortPatternPrefs {
  readonly pattern: string;
  readonly descending: boolean;
}

/** 排序对话框上次用过的串与方向，下次打开时填好；排序本身只做一次，不是列表的偏好 */
const SORT_PREF = defineLocalPref<SortPatternPrefs>({
  key: 'default-theme.playlist-sort-pattern.v1',
  fallback: { pattern: '', descending: false },
  parse: (raw) => {
    const { pattern, descending } = storedRecord(raw);
    return {
      pattern: typeof pattern === 'string' ? pattern : '',
      descending: descending === true,
    };
  },
  format: JSON.stringify,
});

/**
 * 示例用列表开头几首：打开时读一次，之后列表的改动不影响示例。读不到时 `failed` 为真，求值只校验串能否编译；
 * 读到之前 `epoch` 为 null，示例答 loading
 */
function useSample(guid: string) {
  const page = useService(playlistPageKey);
  const [sample, setSample] = useState<readonly PatternTrack[] | 'failed' | null>(null);
  useEffect(() => {
    let alive = true;
    void page.sampleTracks(guid, SAMPLE_SIZE).then((tracks) => {
      if (alive) setSample(tracks ?? 'failed');
    });
    return () => {
      alive = false;
    };
  }, [page, guid]);
  const tracks = sample === null || sample === 'failed' ? NO_TRACKS : sample;
  const run = useCallback(
    (pattern: string) => page.previewPattern(pattern, tracks),
    [page, tracks],
  );
  return { sample: tracks, failed: sample === 'failed', epoch: sample === null ? null : 0, run };
}

/** 一个串的示例：空串不求，答 null；`ready` 时交出各行的值 */
function useValues(
  pattern: string,
  epoch: number | null,
  run: (pattern: string) => Promise<PatternPreview>,
) {
  const result = usePatternPreview(pattern.trim() === '' ? null : pattern, epoch, run);
  if (result === null || result === 'loading') return result;
  return result.status === 'ready' ? result.values : result.status;
}

/** 播放列表页的串对话框：按自定义字符串排序一次，或编辑自定义分组的两个串 */
export function PlaylistPatternDialog({
  kind,
  ...props
}: DialogProps & { readonly kind: PlaylistPatternKind }) {
  return kind === 'sort' ? <SortDialog {...props} /> : <GroupDialog {...props} />;
}

interface DialogProps {
  readonly guid: string;
  /** foo_playcount 确认没装 */
  readonly playcountMissing: boolean;
  /** 宿主按新的串重排了这张列表：列头的排序记号不再对应任何一列 */
  readonly onReordered: () => void;
  readonly onClosed: () => void;
}

/** 按自定义字符串排序：改的是宿主列表本身。失败由页面的曲目操作横幅告知，对话框照常关掉 */
function SortDialog({ guid, playcountMissing, onReordered, onClosed }: DialogProps) {
  const t = useAtomValueRawSync(translateAtom);
  const page = useService(playlistPageKey);
  const [initial] = useState(() => SORT_PREF.read());
  const [pattern, setPattern] = useState(initial.pattern);
  const [descending, setDescending] = useState(initial.descending);
  const { sample, failed, epoch, run } = useSample(guid);
  const result = useValues(pattern, epoch, run);
  const view: PatternPreviewView =
    typeof result === 'object' && result !== null
      ? failed
        ? 'failed'
        : sample.map((track, at) => ({
            key: String(at),
            name: trackDisplayTitle(track),
            value: result[at] || '—',
          }))
      : result;

  return (
    <PatternDialog
      kind="playlist-sort"
      title={t('playlistPage.patternSortTitle')}
      fields={[
        {
          label: t('playlistPage.patternSortLabel'),
          placeholder: '[%date%]',
          value: pattern,
          invalid: view === 'invalid',
          minRows: 1,
          maxRows: 3,
          onChange: setPattern,
        },
      ]}
      extra={
        <Field label={t('playlistPage.patternOrder')}>
          <RadioGroup
            layout="horizontal"
            value={descending ? 'descending' : 'ascending'}
            onChange={(_, data) => setDescending(data.value === 'descending')}
          >
            <Radio value="ascending" label={t('query.ascending')} />
            <Radio value="descending" label={t('query.descending')} />
          </RadioGroup>
        </Field>
      }
      preview={view}
      playcountMissing={playcountMissing}
      save={{
        label: t('playlistPage.patternSort'),
        enabled: view !== null && view !== 'invalid' && view !== 'loading',
        run() {
          SORT_PREF.write({ pattern, descending });
          void page.tracks.sort(guid, pattern, descending).then((ok) => {
            if (ok) onReordered();
          });
          return Promise.resolve(true);
        },
      }}
      onClosed={onClosed}
    />
  );
}

/** 自定义分组的两个串：一级必填，二级可以留空。保存后按它重排宿主列表并重新分组 */
function GroupDialog({ guid, playcountMissing, onReordered, onClosed }: DialogProps) {
  const t = useAtomValueRawSync(translateAtom);
  const page = useService(playlistPageKey);
  const { custom } = useAtomValueRawSync(page.groups.prefsAtom);
  const [primary, setPrimary] = useState(custom.primary);
  const [secondary, setSecondary] = useState(custom.secondary);
  const { sample, failed, epoch, run } = useSample(guid);
  const first = useValues(primary, epoch, run);
  const second = useValues(secondary, epoch, run);
  const nested = secondary.trim() !== '';
  const unknown = t('playlistPage.unknownGroup');
  const view: PatternPreviewView =
    first === null
      ? null
      : first === 'invalid' || second === 'invalid'
        ? 'invalid'
        : first === 'loading' || second === 'loading'
          ? 'loading'
          : failed || first === 'failed' || second === 'failed'
            ? 'failed'
            : sample.map((track, at) => ({
                key: String(at),
                name: trackDisplayTitle(track),
                value: nested
                  ? `${first[at] || unknown} › ${second?.[at] || unknown}`
                  : first[at] || unknown,
              }));

  return (
    <PatternDialog
      kind="playlist-group"
      title={t('playlistPage.patternGroupTitle')}
      fields={[
        {
          label: t('playlistPage.patternGroupLabel'),
          placeholder: '[%album%]',
          value: primary,
          invalid: first === 'invalid',
          minRows: 1,
          maxRows: 3,
          onChange: setPrimary,
        },
        {
          label: t('playlistPage.patternSecondaryLabel'),
          placeholder: '[%discnumber%]',
          value: secondary,
          invalid: second === 'invalid',
          minRows: 1,
          maxRows: 2,
          onChange: setSecondary,
        },
      ]}
      preview={view}
      playcountMissing={playcountMissing}
      save={{
        label: t('playlistPage.patternSave'),
        enabled: view !== null && view !== 'invalid' && view !== 'loading',
        run() {
          page.groups.setEnabled(true);
          void page.groups.setCustom(guid, { primary, secondary }).then(onReordered);
          return Promise.resolve(true);
        },
      }}
      onClosed={onClosed}
    />
  );
}
