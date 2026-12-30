import type { PluralPick } from '../i18n/plural.ts';
import type { Translate } from '../i18n/translate.ts';

/** 一张专辑的首数与总时长，时长按分钟四舍五入：「14 首歌曲、1 小时 7 分钟」。时长为 null 时只写首数 */
export function albumSummary(
  count: number,
  seconds: number | null,
  t: Translate,
  plural: PluralPick,
): string {
  const songs = t(plural(count, 'album.dropdownSongsOne', 'album.dropdownSongs'), { count });
  if (seconds === null) return songs;
  const minutes = Math.round(Math.max(0, seconds) / 60);
  const span =
    minutes >= 60
      ? t('album.dropdownHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
      : t('album.dropdownMinutes', { minutes });
  return t('album.dropdownSummary', { songs, span });
}
