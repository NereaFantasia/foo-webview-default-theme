// 下载设置：音质、下载位置、命名与自定义字段

import { defineLocalPref, recordOf, storedRecord } from '../../kit/localPref.ts';
import { atom } from 'jotai/vanilla';
import { downloadablePlatformsAtom } from '../../playback/musicStatus.ts';
import { MUSIC_QUALITIES, type MusicQuality, type MusicRef } from '../../server/musicObjects.ts';
import type { FinishInput } from './finishDownload.ts';
import { FILE_PATTERNS, FOLDER_PATTERNS } from './naming.ts';
import { canDownload } from './tags.ts';
import { DOWNLOAD_UNITS, type DownloadUnit } from './transfer.ts';

export interface DownloadPrefs {
  /** 总开关。关着时界面上没有下载的入口，排队的曲目留着不下 */
  readonly enabled: boolean;
  /** null 表示同默认音质 */
  readonly quality: MusicQuality | null;
  /** 手选的下载位置；null 表示缺省位置 */
  readonly root: string | null;
  /** Title Formatting 模式，各级文件夹之间用 `\` 分隔；空串表示不建子文件夹 */
  readonly folder: string;
  readonly file: string;
  readonly customFields: FinishInput['customFields'];
  /** 下载页显示大小与速率用的单位 */
  readonly unit: DownloadUnit;
}

const FALLBACK: DownloadPrefs = {
  enabled: false,
  quality: null,
  root: null,
  folder: FOLDER_PATTERNS.artistAlbum,
  file: FILE_PATTERNS.numberTitle,
  customFields: [],
  unit: 'auto',
};

function readField(value: unknown) {
  const { name, pattern } = recordOf(value);
  return typeof name === 'string' && name && typeof pattern === 'string' ? { name, pattern } : null;
}

export const DOWNLOAD_PREFS_STORAGE_KEY = 'default-theme.download-settings.v1';

export const DOWNLOAD_PREFS = defineLocalPref<DownloadPrefs>({
  key: DOWNLOAD_PREFS_STORAGE_KEY,
  fallback: FALLBACK,
  parse: (raw) => {
    const { enabled, quality, root, folder, file, customFields, unit } = storedRecord(raw);
    return {
      enabled: enabled === true,
      quality: MUSIC_QUALITIES.find((value) => value === quality) ?? null,
      root: typeof root === 'string' && root ? root : null,
      folder: typeof folder === 'string' ? folder : FALLBACK.folder,
      file: typeof file === 'string' && file.trim() ? file : FALLBACK.file,
      customFields: Array.isArray(customFields)
        ? customFields.flatMap((field) => readField(field) ?? [])
        : [],
      unit: DOWNLOAD_UNITS.find((value) => value === unit) ?? FALLBACK.unit,
    };
  },
  format: (prefs) => JSON.stringify(prefs),
});

export const downloadEnabledAtom = atom((get) => get(DOWNLOAD_PREFS.atom).enabled);

/** 判断界面上出不出这首曲目、这张专辑或歌单的下载命令 */
export const canDownloadAtom = atom((get) => {
  const enabled = get(downloadEnabledAtom);
  const platforms = get(downloadablePlatformsAtom);
  return (ref: MusicRef) => enabled && canDownload(ref, platforms);
});
