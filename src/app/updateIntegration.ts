import { atom, type Atom } from 'jotai/vanilla';
import type { UpdateNotice } from '../host/infoCenter.ts';
import type { MessageKey } from '../i18n/en.ts';
import type { Translate } from '../i18n/translate.ts';
import type { StartupBlock } from '../update/loaderConfirmation.ts';
import type { UpdateFailure } from '../update/updateState.ts';
import { unfinished, type UpdateStatus, type UpdaterService } from '../update/updater.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { themeProgressText } from '../update/progressText.ts';
import { notesFor } from '../update/changelog.ts';

/** 提取范围表达式中的主版本号，将 `>=X.Y.Z` 格式化为用于界面提示的版本文本 */
export function requiredVersion(range: string | null): string {
  return (range ?? '').replace(/^>=/, '');
}

/** 下次启动用的主题版本：正在安装或待重启的那一版，没有时是正在运行的 `current` */
export function themeAfterRestart(status: UpdateStatus, current: string): string {
  return status.phase === 'downloading' || status.phase === 'installing' || status.phase === 'ready'
    ? status.version
    : current;
}

/** 要用户接着处理的更新状态换成消息中心的条目；还会自动重试的错误只在设置页写 */
export function updateNotice(
  updater: Pick<UpdaterService, 'status' | 'mode' | 'changelog'>,
): Atom<UpdateNotice | null> {
  return atom((get): UpdateNotice | null => {
    const current = get(updater.status);
    switch (current.phase) {
      case 'ready':
        return { kind: 'updateReady', version: current.version };
      case 'available': {
        if (current.rollback || get(updater.mode) !== 'notify') return null;
        const entry = get(updater.changelog)?.entries.find(
          (item) => item.version === current.version,
        );
        const title = entry ? notesFor(entry, get(localeAtom)).notes?.title : undefined;
        return {
          kind: 'updateAvailable',
          version: current.version,
          title: title ?? '',
          ...(title ? { detail: 'update.infoAvailableDetail' } : {}),
        };
      }
      case 'blocked':
        if (current.rollback) return null;
        return current.limit === 'plugin'
          ? {
              kind: 'updatePlugin',
              latest: current.latest,
              required: requiredVersion(current.pluginRange),
            }
          : { kind: 'updateManual' };
      case 'manual':
        if (current.reason === 'state') return { kind: 'updateStateBroken' };
        return current.reason === 'failed-releases' || current.reason === 'pointer'
          ? { kind: 'updateFilesBroken' }
          : { kind: 'updateManual' };
      case 'shared':
        return { kind: 'updateShared' };
      case 'idle':
        return current.gaveUp && current.failure
          ? { kind: 'updateFailed', reason: get(translateAtom)(FAILURE_TEXT[current.failure]) }
          : null;
      case 'off':
      case 'checking':
      case 'downloading':
      case 'installing':
      case 'maintenance':
      case 'replaced':
      default:
        return null;
    }
  });
}

/** 最近一次检查或下载失败的原因，已译好；没有失败时为 null */
export function updateFailure(updater: Pick<UpdaterService, 'status'>): Atom<string | null> {
  return atom((get) => {
    const current = get(updater.status);
    if (current.phase !== 'idle' || !current.failure) return null;
    return get(translateAtom)(failureText(current.failure, current.nightly));
  });
}

function failureText(failure: UpdateFailure, nightly = false): MessageKey {
  return nightly ? 'update.nightlyFailed' : FAILURE_TEXT[failure];
}

const FAILURE_TEXT: Readonly<Record<UpdateFailure, MessageKey>> = {
  offline: 'update.failedOffline',
  proxy: 'update.failedProxy',
  clock: 'update.failedClock',
  tls: 'update.failedTls',
  malformed: 'update.failedSignature',
  unverified: 'update.failedSignature',
  invalid: 'update.failedSignature',
  stale: 'update.failedSignature',
  status: 'update.failedDownload',
  size: 'update.failedDownload',
  hash: 'update.failedDownload',
  format: 'update.failedPackage',
  unsupported: 'update.failedPackage',
  name: 'update.failedPackage',
  content: 'update.failedPackage',
  entry: 'update.failedPackage',
  release: 'update.failedPackage',
  'path-too-long': 'update.failedWrite',
  write: 'update.failedWrite',
  verify: 'update.failedWrite',
  storage: 'update.failedWrite',
};

const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

/** 更新器不运行的原因：用户能自己改的标成错误，运行方式本身不支持的只陈述 */
const OFF_LINE: Readonly<
  Record<StartupBlock['reason'], { readonly key: MessageKey; readonly error: boolean }>
> = {
  layout: { key: 'update.offLayout', error: true },
  host: { key: 'update.offHost', error: true },
  failed: { key: 'update.offUnconfirmed', error: true },
  source: { key: 'update.offSource', error: false },
};

/**
 * 状态需要用户去下载页处理时，答去主题发行页还是插件发行页；不需要时答 null
 * 更新器不运行（off）时原因在启动确认里，由 `block` 传入
 */
export function updateLink(
  status: UpdateStatus,
  block: StartupBlock | null = null,
): 'theme' | 'plugin' | null {
  switch (status.phase) {
    case 'manual':
      return status.reason === 'state' ? null : 'theme';
    case 'blocked':
      return status.limit === 'plugin' ? null : 'theme';
    case 'off':
      if (block?.reason === 'layout') return 'theme';
      return block?.reason === 'host' ? 'plugin' : null;
    case 'idle':
    case 'ready':
    case 'shared':
    case 'checking':
    case 'available':
    case 'downloading':
    case 'installing':
    case 'maintenance':
    case 'replaced':
    default:
      return null;
  }
}

/**
 * 派发主题更新卡状态说明行文本与错误标示；未检查或无异常阶段返回空契约
 * 更新器不运行（off）时原因在启动确认里，由 `block` 传入
 */
export function statusLine(
  status: UpdateStatus,
  t: Translate,
  locale: string,
  block: StartupBlock | null = null,
): { readonly text?: string; readonly error: boolean } {
  switch (status.phase) {
    case 'maintenance':
      return { text: t('update.pluginMaintenance'), error: false };
    case 'off': {
      if (status.reason === 'storage') return { text: t('update.storageUnavailable'), error: true };
      // 启动确认还没结束，没有原因可说
      if (!block) return { text: undefined, error: false };
      const { key, error } = OFF_LINE[block.reason];
      const params =
        block.reason === 'host' ? { version: block.version, required: block.required } : undefined;
      return { text: t(key, params), error };
    }
    case 'idle': {
      if (status.failure) {
        const reason = t(failureText(status.failure, status.nightly));
        return { text: status.gaveUp ? t('update.gaveUp', { reason }) : reason, error: true };
      }
      const time = status.checkedAt === null ? null : TIME.format(status.checkedAt);
      return { text: time === null ? undefined : t('update.upToDate', { time }), error: false };
    }
    case 'checking':
      return { text: t('update.checking'), error: false };
    case 'downloading':
    case 'installing':
      return { text: themeProgressText(t, locale, status) ?? undefined, error: false };
    case 'ready': {
      const params = { version: status.version, latest: status.latest };
      return {
        text: t(unfinished(status) ? 'update.readyMore' : 'update.ready', params),
        error: false,
      };
    }
    case 'available':
      return {
        text: t(status.rollback ? 'update.rollback' : 'update.available', {
          version: status.version,
        }),
        error: false,
      };
    case 'blocked':
      if (status.rollback)
        return { text: t('update.rollbackPlugin', { version: status.latest }), error: false };
      return status.limit === 'plugin'
        ? {
            text: t('update.blockedPlugin', {
              latest: status.latest,
              required: requiredVersion(status.pluginRange),
            }),
            error: false,
          }
        : { text: t('update.manual'), error: true };
    case 'manual':
      return {
        text: t(
          status.reason === 'state'
            ? 'update.stateBroken'
            : status.reason === 'failed-releases' || status.reason === 'pointer'
              ? 'update.filesBroken'
              : 'update.manual',
        ),
        error: true,
      };
    case 'shared':
      return { text: t('update.shared'), error: false };
    case 'replaced':
      return { text: t('update.replaced'), error: false };
  }
}
