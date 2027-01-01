import { fb } from 'foo-webview-sdk/bridge';
import { FluentProvider, webDarkTheme, webLightTheme } from '@fluentui/react-components';
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { use } from 'react';
import { createRoot } from 'react-dom/client';
import { readThemeLink, themeLinksKey } from '../../src/app/changelogLinks.ts';
import { UpdateRoot } from '../../src/app/UpdateRoot.tsx';
import { updateFailure, updateNotice } from '../../src/app/updateIntegration.ts';
import { startInfoCenter, infoCenterKey } from '../../src/host/infoCenter.ts';
import { startWindowShell, windowShellKey } from '../../src/host/windowShell.ts';
import { startLocale } from '../../src/i18n/locale.ts';
import { startExternalLinkGate } from '../../src/kit/external-link/externalLinkGate.ts';
import { ExternalLinkProvider } from '../../src/kit/external-link/ExternalLinkProvider.tsx';
import { bindService } from '../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../src/kit/useService.ts';
import { startCommandRegistry, commandsKey } from '../../src/nav/commandRegistry.ts';
import { historyKey, startNavHistory } from '../../src/nav/navHistory.ts';
import { CommandsContext } from '../../src/nav/useCommand.ts';
import { CaptionButtons } from '../../src/shell/CaptionButtons.tsx';
import { InfoCenterButton } from '../../src/shell/info-center/InfoCenterButton.tsx';
import { startMusicClient } from '../../src/playback/musicClient.ts';
import { musicComponentsKey, startMusicComponents } from '../../src/playback/musicComponents.ts';
import { musicStatusKey, startMusicStatus } from '../../src/playback/musicStatus.ts';
import { OnboardingModulesContext } from '../../src/settings/onboarding/onboardingSlots.ts';
import {
  BackendStatusContext,
  UpdateSettingsContext,
} from '../../src/settings/updateSettingsContext.ts';
import { startChangelogView, changelogViewKey } from '../../src/update/changelogView.ts';
import type { PublishedKey } from '../../src/update/contract.ts';
import {
  confirmedStartupAtom,
  type ConfirmedStartup,
} from '../../src/update/loaderConfirmation.ts';
import { startUpdater, updaterKey } from '../../src/update/updater.ts';
import { startBackendConnection } from '../../src/server/backendConnection.ts';
import { startBackendBootstrap, backendBootstrapKey } from '../../src/update/backendBootstrap.ts';
import { startPluginUpdater, pluginUpdaterKey } from '../../src/update/pluginUpdater.ts';
import { createMemoryConfigWriter } from './dataWriter.ts';

function Settings() {
  return (
    <>
      {use(UpdateSettingsContext)}
      {use(BackendStatusContext)}
    </>
  );
}

function OnboardingStep() {
  return use(OnboardingModulesContext);
}

/** `page` 选择挂载设置页里的「更新」分区与本地服务的一行，还是引导第 4 步里的本地服务与在线音乐模块卡 */
export function mountChangelogPage(
  keys: readonly PublishedKey[],
  startup: ConfirmedStartup,
  page: 'settings' | 'onboarding' = 'settings',
  nightlyKeys: readonly PublishedKey[] = [],
) {
  const store = createStore();
  const writer = createMemoryConfigWriter(fb);
  const updater = startUpdater(store, { keys, nightlyKeys, writer, pause: async () => {} });
  const connection = startBackendConnection(store);
  const backend = startBackendBootstrap(store, connection);
  const plugin = startPluginUpdater(store, updater, backend, connection, { keys });
  const client = startMusicClient(connection);
  const music = startMusicStatus(store, client, connection.port, async () => {}, null);
  const components = startMusicComponents(store, {
    client,
    status: music,
    updates: { roots: atom(null), auto: atom(false), revert: atom(false) },
  });
  const history = startNavHistory(store);
  const windowShell = startWindowShell(store);
  const view = startChangelogView(store, updater, writer);
  const commands = startCommandRegistry(window);
  const locale = startLocale(store, fb, 'zh-CN');
  const links = startExternalLinkGate(store, fb, writer);
  const info = startInfoCenter(
    store,
    { playcountMissing: atom(false), libraryNotConfigured: atom(false) },
    fb,
    writer,
    undefined,
    undefined,
    {
      notice: updateNotice(updater),
      failure: updateFailure(updater),
      restart: updater.restart,
      check: updater.check,
      install: updater.install,
      reset: updater.reset,
      showChangelog: view.show,
      showModules: () => {},
      backend: {
        failed: atom((get) => get(backend.status).phase === 'failed'),
        retry: backend.retry,
      },
    },
  );
  const services = serviceMap([
    bindService(updaterKey, updater),
    bindService(backendBootstrapKey, backend),
    bindService(pluginUpdaterKey, plugin),
    bindService(changelogViewKey, view),
    bindService(themeLinksKey, {
      available: (target) => readThemeLink(target) !== null,
      open: (target) => {
        document.documentElement.dataset['openedLink'] = target;
      },
    }),
    bindService(commandsKey, commands),
    bindService(infoCenterKey, info),
    bindService(historyKey, history),
    bindService(windowShellKey, windowShell),
    bindService(musicStatusKey, music),
    bindService(musicComponentsKey, components),
  ]);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  root.render(
    <Provider store={store}>
      <ServicesContext value={services}>
        <CommandsContext value={commands}>
          <FluentProvider
            theme={
              matchMedia('(prefers-color-scheme: dark)').matches ? webDarkTheme : webLightTheme
            }
          >
            <ExternalLinkProvider service={links}>
              <UpdateRoot>
                {page === 'settings' ? <Settings /> : <OnboardingStep />}
                <InfoCenterButton />
                <CaptionButtons />
              </UpdateRoot>
            </ExternalLinkProvider>
          </FluentProvider>
        </CommandsContext>
      </ServicesContext>
    </Provider>,
  );
  store.set(confirmedStartupAtom, startup);
  window.addEventListener(
    'pagehide',
    () => {
      root.unmount();
      info.dispose();
      links.dispose();
      view.dispose();
      plugin.dispose();
      components.dispose();
      music.dispose();
      updater.dispose();
      backend.dispose();
      connection.dispose();
      locale.dispose();
      commands.dispose();
      windowShell.dispose();
    },
    { once: true },
  );
}
