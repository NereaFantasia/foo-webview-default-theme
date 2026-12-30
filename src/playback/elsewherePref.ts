import { defineLocalPref, ON_OFF } from '../kit/localPref.ts';
import { MUSIC_PLATFORMS, type MusicPlatform } from '../server/musicObjects.ts';

/** 页面上是否列出其他平台的内容。只管自动列出的，用户主动查找不受影响 */
export const ELSEWHERE_SHOWN = defineLocalPref<boolean>({
  key: 'default-theme.elsewhere-shown.v1',
  fallback: true,
  ...ON_OFF,
});

/** 不列出这几个平台的内容。存不列的，新装的平台因此缺省列出 */
export const ELSEWHERE_HIDDEN = defineLocalPref<readonly MusicPlatform[]>({
  key: 'default-theme.elsewhere-hidden.v1',
  fallback: [],
  parse: (raw) => {
    const hidden = raw.split(',');
    return MUSIC_PLATFORMS.filter((platform) => hidden.includes(platform));
  },
  format: (hidden) => hidden.join(','),
});
