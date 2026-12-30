import type { Translate } from '../../i18n/translate.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import type { FieldOrigin } from './albumFields.ts';

/** 提供这个平台的在线音乐模块 */
export const MODULES = { wy: 'ncm', tx: 'qq' } as const;

export function originName(t: Translate, origin: FieldOrigin): string {
  if (origin === 'folder') return t('albumInfo.folder');
  return origin === 'mb' ? 'MusicBrainz' : platformName(t, origin);
}
