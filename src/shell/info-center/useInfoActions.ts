import { useStore } from 'jotai/react';
import { infoCenterKey, type InfoKind } from '../../host/infoCenter.ts';
import { openLibraryPreferences } from '../../host/libraryContract.ts';
import { PLUGIN_RELEASES_PAGE, THEME_RELEASES_PAGE } from '../../host/releasePages.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { useExternalLinks } from '../../kit/external-link/ExternalLinkProvider.tsx';
import { useService } from '../../kit/useService.ts';
import { historyKey } from '../../nav/navHistory.ts';
import { stopFollowingCursor } from '../../playback/followCursorNotice.ts';

/** 能渲染本地全景声文件的公开组件，由用户自己下载安装 */
const ATMOS_COMPONENT_PAGE = 'https://github.com/TheM14/foo_input_joc/releases';
const PLAYCOUNT_PAGE = 'https://www.foobar2000.org/components/view/foo_playcount';

export interface InfoAction {
  readonly label: MessageKey;
  readonly primary?: true;
  /** 去别处继续的动作，浮层随之收起；没有的在原位显示结果 */
  readonly leaves?: true;
  run(): void;
}

/** 各种消息能做的事，最该做的排在最前 */
export function useInfoActions(): (kind: InfoKind) => readonly InfoAction[] {
  const store = useStore();
  const service = useService(infoCenterKey);
  const history = useService(historyKey);
  const links = useExternalLinks();
  const page = (label: MessageKey, url: string): InfoAction => ({
    label,
    leaves: true,
    run: () => links.open(url),
  });
  const settings = (label: MessageKey, subject: string): InfoAction => ({
    label,
    leaves: true,
    run: () => history.navigate({ id: 'settings', subject }),
  });
  const log: InfoAction = {
    label: 'update.logView',
    leaves: true,
    run: () => service.showChangelog(),
  };
  const downloads: InfoAction = {
    label: 'download.show',
    leaves: true,
    run: () => history.navigate({ id: 'downloads' }),
  };
  const modules: InfoAction = {
    label: 'info.viewModules',
    leaves: true,
    run: () => service.showModules(),
  };
  const restart = (kind: 'updateReady' | 'moduleReady'): InfoAction => ({
    label: 'update.restartNow',
    primary: true,
    run: () => service.restartForUpdate(kind),
  });
  const recheck: InfoAction = { label: 'info.retry', run: () => service.retry() };
  const plugin = settings('info.viewPlugin', 'update');
  const pluginPage = page('update.openPluginReleases', PLUGIN_RELEASES_PAGE);
  const themePage = page('update.openReleases', THEME_RELEASES_PAGE);
  const actions: Readonly<Record<InfoKind, readonly InfoAction[]>> = {
    hostTooOld: [{ ...pluginPage, primary: true }],
    hostVersionUnreadable: [recheck],
    hostUnreachable: [recheck],
    hostMethodMissing: [pluginPage],
    updateReady: [restart('updateReady'), log],
    updateAvailable: [
      { label: 'update.installNow', primary: true, run: () => service.installUpdate() },
      log,
    ],
    updatePlugin: [plugin],
    pluginAvailable: [plugin],
    moduleReady: [restart('moduleReady'), modules],
    moduleAvailable: [modules],
    pluginUnrepaired: [plugin],
    pluginFailed: [plugin],
    startupUnconfirmed: [{ label: 'startup.confirmRetry', run: () => service.retryStartup() }],
    backendUnavailable: [{ label: 'update.retry', run: () => service.retryBackend() }],
    preferenceStorageUnavailable: [],
    preferencesUnsaved: [{ label: 'saving.retry', run: () => void service.retryPreferences() }],
    listenHistoryUnsaved: [],
    loginExpired: [settings('info.signInAgain', 'music')],
    downloadsPaused: [downloads],
    downloadsPartlyPaused: [downloads],
    updateStateBroken: [{ label: 'update.reset', run: () => service.resetUpdate() }],
    updateFilesBroken: [themePage],
    updateFailed: [{ label: 'update.retry', run: () => service.retryUpdate() }],
    updateManual: [themePage],
    updateShared: [],
    playbackFollowsCursor: [
      { label: 'info.followCursorOff', run: () => void stopFollowingCursor(store) },
    ],
    playcountMissing: [page('info.viewComponent', PLAYCOUNT_PAGE)],
    atmosComponentMissing: [page('info.atmosDownload', ATMOS_COMPONENT_PAGE)],
    libraryNotConfigured: [
      { label: 'onboarding.addFolders', leaves: true, run: () => void openLibraryPreferences() },
    ],
    windowEffectsLimited: [],
  };
  return (kind) => actions[kind];
}
