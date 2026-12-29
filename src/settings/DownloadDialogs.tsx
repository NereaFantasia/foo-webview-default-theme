import { Button } from '@fluentui/react-components';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useEffect, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { patternSegments, safeSegment } from '../track/download/naming.ts';
import { DOWNLOAD_PREFS } from '../track/download/prefs.ts';
import { evalPatterns, sampleTracks, type SampleTrack } from '../track/download/preview.ts';
import { downloadsKey } from '../track/download/service.ts';
import { FieldAdder } from '../track/FieldAdder.tsx';
import { PatternDialog, usePatternPreview, type PatternSample } from '../track/PatternDialog.tsx';

/** 自定义字段的候选名称，不含下载时固定写入的字段 */
const SUGGESTED = [
  'GENRE',
  'COMMENT',
  'GROUPING',
  'COMPOSER',
  'LYRICIST',
  'ARRANGER',
  'LABEL',
  'ARTISTSORTORDER',
  'ALBUMARTISTSORTORDER',
];

function useSamples(): readonly SampleTrack[] | null {
  const [samples, setSamples] = useState<readonly SampleTrack[] | null>(null);
  useEffect(() => {
    let alive = true;
    void sampleTracks().then((found) => {
      if (alive) setSamples(found);
    });
    return () => {
      alive = false;
    };
  }, []);
  return samples;
}

/** 示例区此刻画什么：没有可示例的曲目时写一行说明 */
function viewOf(
  result: readonly PatternSample[] | 'failed' | 'loading' | null,
  empty: string,
): readonly PatternSample[] | 'failed' | 'loading' | null {
  return Array.isArray(result) && !result.length
    ? [{ key: 'empty', name: empty, value: '' }]
    : result;
}

interface DialogProps {
  onClosed(): void;
}

/** 编辑文件夹与文件名的写法；示例是随机几首媒体库曲目套用写法后的相对路径 */
export function DownloadNamesDialog({ onClosed }: DialogProps) {
  const t = useAtomValueRawSync(translateAtom);
  const downloads = useService(downloadsKey);
  const [initial] = useState(useAtomValueRawSync(DOWNLOAD_PREFS.atom));
  const [folder, setFolder] = useState(initial.folder);
  const [file, setFile] = useState(initial.file);
  const samples = useSamples();
  const run = useCallback(
    async (input: string) => {
      const [folderPattern = '', filePattern = ''] = input.split('\n');
      const patterns = patternSegments(folderPattern, filePattern);
      const rows = await Promise.all(
        (samples ?? []).map(async ({ handle, title }) => {
          const values = await evalPatterns(handle, patterns);
          const path = values?.map(safeSegment).filter(Boolean).join('\\');
          return path === undefined ? null : { key: handle, name: title, value: path };
        }),
      );
      return rows.every((row) => row !== null) ? rows : 'failed';
    },
    [samples],
  );
  const empty = file.trim() === '';
  const preview = usePatternPreview(empty ? null : `${folder}\n${file}`, samples && 1, run);
  const field = { invalid: false, minRows: 1, maxRows: 3 };

  return (
    <PatternDialog
      kind="download-names"
      title={t('download.namesTitle')}
      fields={[
        {
          ...field,
          label: t('download.folders'),
          placeholder: t('download.folderPlaceholder'),
          value: folder,
          onChange: setFolder,
        },
        {
          ...field,
          label: t('download.fileName'),
          placeholder: '%title%',
          value: file,
          onChange: setFile,
        },
      ]}
      preview={viewOf(preview, t('download.noSample'))}
      playcountMissing={false}
      save={{
        label: t('download.save'),
        enabled: !empty,
        run: () => {
          downloads.setPrefs({ folder, file });
          return Promise.resolve(true);
        },
      }}
      onClosed={onClosed}
    />
  );
}

/** 编辑自定义字段：字段名加 Title Formatting 写法；示例是各字段在一首曲目上的值 */
export function DownloadFieldsDialog({ onClosed }: DialogProps) {
  const t = useAtomValueRawSync(translateAtom);
  const downloads = useService(downloadsKey);
  const [fields, setFields] = useState(useAtomValueRawSync(DOWNLOAD_PREFS.atom).customFields);
  const samples = useSamples();
  const run = useCallback(
    async (input: string) => {
      const sample = samples?.[0];
      if (!sample) return [];
      const lines = input.split('\n');
      const names = lines.slice(0, lines.length / 2);
      const values = await evalPatterns(sample.handle, lines.slice(lines.length / 2));
      return values
        ? names.map((name, at) => ({ key: name, name, value: values[at] || '—' }))
        : 'failed';
    },
    [samples],
  );
  // 名称与写法里都不会有换行，前一半是名称、后一半是写法
  const input = fields.length
    ? [
        ...fields.map((item) => item.name),
        ...fields.map((item) => item.pattern.replaceAll('\n', '')),
      ].join('\n')
    : null;
  const preview = usePatternPreview(input, samples && 1, run);

  return (
    <PatternDialog
      kind="download-fields"
      title={t('download.fields')}
      fields={fields.map((item, at) => ({
        label: item.name,
        placeholder: '%genre%',
        value: item.pattern,
        invalid: false,
        minRows: 1,
        maxRows: 3,
        tools: (
          <Button
            appearance="subtle"
            size="small"
            icon={<Dismiss16Regular />}
            aria-label={t('download.removeField', { name: item.name })}
            onClick={() => setFields(fields.filter((_, index) => index !== at))}
          />
        ),
        onChange: (pattern) =>
          setFields(fields.map((old, index) => (index === at ? { ...old, pattern } : old))),
      }))}
      extra={
        <FieldAdder
          names={fields.map((item) => item.name)}
          suggestions={SUGGESTED}
          disabled={false}
          t={t}
          onAdd={(name) => {
            const key = name.toUpperCase();
            if (!fields.some((item) => item.name === key))
              setFields([...fields, { name: key, pattern: '' }]);
          }}
        />
      }
      preview={viewOf(preview, t('download.noSample'))}
      playcountMissing={false}
      save={{
        label: t('download.save'),
        enabled: fields.every((item) => item.pattern.trim()),
        run: () => {
          downloads.setPrefs({ customFields: fields });
          return Promise.resolve(true);
        },
      }}
      onClosed={onClosed}
    />
  );
}
