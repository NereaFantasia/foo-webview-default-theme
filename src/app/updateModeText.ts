import type { MessageKey } from '../i18n/en.ts';
import type { UpdateMode } from '../update/updatePrefs.ts';

/** 更新方式的名称与说明，设置页与引导共用 */
export const UPDATE_MODE_TEXT: Readonly<
  Record<UpdateMode, { readonly label: MessageKey; readonly description: MessageKey }>
> = {
  off: { label: 'update.modeOff', description: 'update.modeOffHint' },
  notify: { label: 'update.modeNotify', description: 'update.modeNotifyHint' },
  auto: { label: 'update.modeAuto', description: 'update.modeAutoHint' },
};
