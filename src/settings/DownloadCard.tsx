import { Button, Switch } from '@fluentui/react-components';
import { ArrowDownload20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { MUSIC_QUALITIES, type MusicTrack } from '../server/musicObjects.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { FILE_PATTERNS, FOLDER_PATTERNS } from '../track/download/naming.ts';
import { DOWNLOAD_PREFS } from '../track/download/prefs.ts';
import { downloadsKey } from '../track/download/service.ts';
import { downloadTags } from '../track/download/tags.ts';
import { DOWNLOAD_UNITS, UNIT_SCALES } from '../track/download/transfer.ts';
import styles from './DownloadCard.module.css';
import { DownloadFieldsDialog, DownloadNamesDialog } from './DownloadDialogs.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';

/** 写法示例与标签示例用的曲目 */
const SAMPLE: MusicTrack = {
  ref: { platform: 'wy', id: '186016' },
  title: 'Harbor Road',
  subtitle: null,
  artists: [{ ref: null, name: 'The Quiet Coast' }],
  album: { ref: null, title: 'Harbor Lights' },
  durationMs: null,
  artwork: null,
  qualities: [],
  access: null,
  releaseDate: '2024-03-15',
  disc: 1,
  trackNumber: 2,
};

const FILE_SAMPLES = {
  numberTitle: '02 Harbor Road',
  title: 'Harbor Road',
  artistTitle: 'The Quiet Coast - Harbor Road',
  titleArtist: 'Harbor Road - The Quiet Coast',
} as const satisfies Record<keyof typeof FILE_PATTERNS, string>;

const FOLDER_SAMPLES = {
  none: '',
  artist: 'The Quiet Coast\\',
  artistAlbum: 'The Quiet Coast\\Harbor Lights\\',
} as const satisfies Record<keyof typeof FOLDER_PATTERNS, string>;

const FILE_KINDS = ['numberTitle', 'title', 'artistTitle', 'titleArtist'] as const;
const FOLDER_KINDS = ['none', 'artist', 'artistAlbum'] as const;

/** 在线音乐页的「下载」卡，卡头是总开关 */
export function DownloadCard() {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const controls = useViewControlStyles();
  const downloads = useService(downloadsKey);
  const prefs = useAtomValueRawSync(DOWNLOAD_PREFS.atom);
  const root = useAtomValueRawSync(downloads.root);
  const [editing, setEditing] = useState<'names' | 'fields' | null>(null);

  const file = FILE_KINDS.find((kind) => FILE_PATTERNS[kind] === prefs.file);
  const folder = FOLDER_KINDS.find((kind) => FOLDER_PATTERNS[kind] === prefs.folder);
  const example =
    file && folder
      ? t('download.example', { path: `${FOLDER_SAMPLES[folder]}${FILE_SAMPLES[file]}.flac` })
      : undefined;
  const tags = [
    ...Object.entries(downloadTags(SAMPLE) ?? {}).map(([name, values]) => [name, values[0]]),
    ...prefs.customFields.map(({ name, pattern }) => [name, pattern]),
    [t('download.cover'), '✓'],
  ];

  return (
    <>
      <SettingsExpander
        icon={<ArrowDownload20Regular />}
        title={t('download.title')}
        description={t('download.detail')}
        control={({ labelId, descriptionId }) => (
          <Switch
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            checked={prefs.enabled}
            onChange={(_, data) => downloads.setPrefs({ enabled: data.checked })}
          />
        )}
      >
        {prefs.enabled && (
          <>
            <SettingsRow
              title={t('download.quality')}
              description={t('download.qualityDetail')}
              field
            >
              {(ids) => (
                <SettingsSelect
                  {...ids}
                  options={[
                    { value: 'default' as const, label: t('download.qualityDefault') },
                    ...MUSIC_QUALITIES.map((value) => ({
                      value,
                      label: t(`online.qualityOption.${value}`),
                    })),
                  ]}
                  value={prefs.quality ?? 'default'}
                  onChange={(value) =>
                    downloads.setPrefs({ quality: value === 'default' ? null : value })
                  }
                />
              )}
            </SettingsRow>
            <SettingsRow
              title={t('download.location')}
              description={root ?? t('download.locationUnset')}
              clamp
            >
              {() => (
                <Button className={controls.field} onClick={() => void downloads.chooseRoot()}>
                  {t(root ? 'download.change' : 'download.choose')}
                </Button>
              )}
            </SettingsRow>
            <SettingsRow
              title={t('download.fileName')}
              {...(example ? { description: example } : {})}
              field
            >
              {(ids) => (
                <SettingsSelect
                  {...ids}
                  options={[
                    ...FILE_KINDS.map((value) => ({ value, label: t(`download.file.${value}`) })),
                    { value: 'custom' as const, label: t('download.custom') },
                  ]}
                  value={file ?? 'custom'}
                  // 选「自定义」只打开对话框，写法保存之后才算数
                  onChange={(value) =>
                    value === 'custom'
                      ? setEditing('names')
                      : downloads.setPrefs({ file: FILE_PATTERNS[value] })
                  }
                />
              )}
            </SettingsRow>
            <SettingsRow title={t('download.folders')} field>
              {(ids) => (
                <SettingsSelect
                  {...ids}
                  options={[
                    ...FOLDER_KINDS.map((value) => ({
                      value,
                      label: t(`download.folder.${value}`),
                    })),
                    { value: 'custom' as const, label: t('download.custom') },
                  ]}
                  value={folder ?? 'custom'}
                  onChange={(value) =>
                    value === 'custom'
                      ? setEditing('names')
                      : downloads.setPrefs({ folder: FOLDER_PATTERNS[value] })
                  }
                />
              )}
            </SettingsRow>
            {(!file || !folder) && (
              <SettingsRow
                title={t('download.namesTitle')}
                description={[prefs.folder, prefs.file].filter(Boolean).join('\\')}
                clamp
                nested
              >
                {() => (
                  <Button className={controls.field} onClick={() => setEditing('names')}>
                    {t('download.edit')}
                  </Button>
                )}
              </SettingsRow>
            )}
            <SettingsRow
              title={t('download.fields')}
              description={
                new Intl.ListFormat(locale, { type: 'conjunction', style: 'narrow' }).format(
                  prefs.customFields.map((field) => field.name),
                ) || t('download.fieldsNone')
              }
              clamp
            >
              {() => (
                <Button className={controls.field} onClick={() => setEditing('fields')}>
                  {t('download.edit')}
                </Button>
              )}
            </SettingsRow>
            <SettingsRow title={t('download.unit')} field>
              {(ids) => (
                <SettingsSelect
                  {...ids}
                  options={DOWNLOAD_UNITS.map((value) => ({
                    value,
                    label: value === 'auto' ? t('download.unitAuto') : UNIT_SCALES[value].speed,
                  }))}
                  value={prefs.unit}
                  onChange={(unit) => downloads.setPrefs({ unit })}
                />
              )}
            </SettingsRow>
            <SettingsRow title={t('download.tags')} description={t('download.tagsExample')} block>
              {() => (
                <dl className={styles.tags}>
                  {tags.map(([name, value]) => (
                    <div key={name} className={styles.tag}>
                      <dt>{name}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </SettingsRow>
          </>
        )}
      </SettingsExpander>
      {editing === 'names' && <DownloadNamesDialog onClosed={() => setEditing(null)} />}
      {editing === 'fields' && <DownloadFieldsDialog onClosed={() => setEditing(null)} />}
    </>
  );
}
