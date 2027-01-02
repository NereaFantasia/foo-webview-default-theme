import type { InfoKind, InfoMessage } from '../../host/infoCenter.ts';
import type { MessageKey } from '../../i18n/en.ts';
import type { Translate } from '../../i18n/translate.ts';

interface InfoText {
  readonly title: MessageKey;
  readonly detail?: MessageKey;
  /** 操作进行中换上的标题，这时不写说明；没有的保持原样 */
  readonly busy?: MessageKey;
}

const TEXTS: Readonly<Record<InfoKind, InfoText>> = {
  hostTooOld: { title: 'info.hostTooOld', detail: 'info.hostTooOldDetail' },
  hostVersionUnreadable: { title: 'info.hostVersionUnreadable', detail: 'info.hostReadDetail' },
  hostUnreachable: { title: 'info.hostUnreachable', detail: 'info.hostReadDetail' },
  hostMethodMissing: { title: 'info.hostMethodMissing', detail: 'info.hostReadDetail' },
  updateReady: {
    title: 'update.infoReady',
    detail: 'info.updateReadyDetail',
    busy: 'info.restarting',
  },
  updateAvailable: {
    title: 'update.infoAvailable',
    detail: 'update.available',
    busy: 'info.updateDownloading',
  },
  updatePlugin: { title: 'update.infoPlugin', detail: 'info.updatePluginDetail' },
  pluginAvailable: { title: 'info.pluginAvailable', detail: 'info.pluginAvailableDetail' },
  moduleReady: {
    title: 'info.moduleReady',
    detail: 'info.moduleReadyDetail',
    busy: 'info.restarting',
  },
  moduleAvailable: { title: 'info.moduleAvailable', detail: 'info.moduleAvailableDetail' },
  pluginUnrepaired: { title: 'update.pluginNeedsRepair' },
  pluginFailed: { title: 'info.pluginFailed', detail: 'info.pluginRestored' },
  startupUnconfirmed: { title: 'startup.unconfirmed', detail: 'startup.unconfirmedDetail' },
  backendUnavailable: {
    title: 'update.backendFailed',
    detail: 'info.backendDetail',
    busy: 'update.backendConnecting',
  },
  preferenceStorageUnavailable: {
    title: 'info.preferenceStorageUnavailable',
    detail: 'saving.unavailable',
  },
  preferencesUnsaved: {
    title: 'info.preferencesUnsaved',
    detail: 'info.preferencesDetail',
    busy: 'saving.pending',
  },
  listenHistoryUnsaved: {
    title: 'info.listenHistoryUnsaved',
    detail: 'info.listenHistoryUnsavedDetail',
  },
  loginExpired: { title: 'info.loginExpired' },
  downloadsPaused: { title: 'info.downloadsPaused' },
  downloadsPartlyPaused: { title: 'info.downloadsPartlyPaused' },
  updateStateBroken: {
    title: 'info.updateStateBroken',
    detail: 'info.updateStateBrokenDetail',
    busy: 'update.checking',
  },
  updateFilesBroken: {
    title: 'info.updateFilesBroken',
    detail: 'info.updateFilesBrokenDetail',
  },
  updateFailed: {
    title: 'update.infoFailed',
    detail: 'update.gaveUp',
    busy: 'update.checking',
  },
  updateManual: { title: 'update.infoManual', detail: 'info.updateManualDetail' },
  updateShared: { title: 'update.infoShared', detail: 'info.updateSharedDetail' },
  playbackFollowsCursor: { title: 'info.followCursor', detail: 'info.followCursorDetail' },
  playcountMissing: { title: 'info.playcountMissing', detail: 'info.playcountDetail' },
  atmosComponentMissing: { title: 'info.atmosMissing', detail: 'info.atmosDetail' },
  libraryNotConfigured: { title: 'info.libraryNotConfigured' },
  windowEffectsLimited: { title: 'info.windowEffectsFailed', detail: 'info.windowEffectsDetail' },
};

export function infoTitle(t: Translate, { kind, params, busy }: InfoMessage): string {
  const text = TEXTS[kind];
  return t((busy && text.busy) || text.title, params);
}

export function infoDetail(t: Translate, message: InfoMessage): string | null {
  const text = TEXTS[message.kind];
  const key = message.detail ?? text.detail;
  return key && !(message.busy && text.busy) ? t(key, message.params) : null;
}

/** 信息键的名称：最重要的那条，有更新时带上版本号，后面写还有几条 */
export function infoKeyLabel(t: Translate, messages: readonly InfoMessage[]): string {
  const [top] = messages;
  if (!top) return t('info.title');
  let title = infoTitle(t, top);
  if (!top.busy && top.kind === 'updateAvailable') title = t('info.keyUpdateAvailable', top.params);
  if (!top.busy && top.kind === 'updateReady') title = t('info.keyUpdateReady', top.params);
  return messages.length > 1 ? t('info.keyMore', { title, count: messages.length - 1 }) : title;
}
