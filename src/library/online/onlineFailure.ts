import type { MessageKey } from '../../i18n/en.ts';
import type { Translate } from '../../i18n/translate.ts';
import type { MusicClientFailureCode } from '../../playback/musicClient.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';

const REASONS: Partial<Record<MusicClientFailureCode, MessageKey>> = {
  timeout: 'online.reason.timeout',
  'upstream-unavailable': 'online.reason.upstream',
  'rate-limited': 'online.reason.rateLimited',
};

/** 失败原因写请求的那个平台；没列的失败码答 undefined，只显示基础失败提示 */
export function failureDetail(
  code: MusicClientFailureCode,
  t: Translate,
  platform: MusicPlatform,
): string | undefined {
  const reason = REASONS[code];
  return reason && t(reason, { platform: platformName(t, platform) });
}
