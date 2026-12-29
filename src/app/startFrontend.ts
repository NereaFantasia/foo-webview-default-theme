import { createElement, StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createStore } from 'jotai/vanilla';
import { recordError } from '../diagnostics/globalErrors.ts';
import { startWindowMode, windowModeAtom } from '../host/windowMode.ts';
import { BUILTIN_MESSAGES, createTranslate, resolveBuiltin } from '../i18n/translate.ts';
import { watchMenuShift } from '../kit/menuShift.ts';
import { preventHostContextMenu } from '../kit/swallowContextMenu.ts';
import { StartupNotice, type StartupNoticeState } from './StartupNotice.tsx';
import { startupOverlay } from './startupOverlay.ts';
import type { AppServices } from './services.ts';

function CommittedRoot({
  children,
  confirm,
}: {
  readonly children: ReactNode;
  readonly confirm: () => Promise<void>;
}) {
  useEffect(() => {
    startupOverlay.dismiss();
    void confirm();
  }, [confirm]);
  return children;
}

/**
 * 先确认运行方式，再启动业务服务、读取偏好；面板不会创建写入助手或播放等业务服务
 * 等待期间由页面里的等待层显示当前步骤，界面挂上或进入说明页时收起
 */
export function startFrontend(container: HTMLElement) {
  // 确认窗口模式要等宿主应答，等待期间先取界面与服务装配的代码，这些代码只在独立窗口与预览模式下使用。
  // 两支模块因此在确认之前求值，顶层不能注册监听或调用宿主
  const appModules = Promise.all([import('../App.tsx'), import('./appServices.ts')]);
  // 加载失败由 launch 处理；面板模式与说明页不使用这份结果，不报未处理的拒绝
  appModules.catch(() => {});
  const store = createStore();
  // 右键只出主题自己的菜单。原生菜单里的重新加载界面仍可按 F5，开发者工具在宿主开启时按 F12
  const releaseMenu = preventHostContextMenu();
  const releaseShift = watchMenuShift();
  const mode = startWindowMode(store, undefined, import.meta.env.DEV);
  const root = createRoot(container, {
    // 组件抛出的错误没有被接住时，React 会卸掉整个界面。换成说明页，否则窗口一直是空白
    onUncaughtError(error) {
      reportError(error);
      if (crashed || disposed) return;
      crashed = true;
      services?.resume.abandon();
      // React 正在提交卸载，等它结束再渲染
      setTimeout(() => {
        if (!disposed) notice('crashed');
      });
    },
  });
  const t = createTranslate(BUILTIN_MESSAGES[resolveBuiltin(navigator.language)], {});
  let disposed = false;
  let starting = false;
  let startFailed = false;
  let crashed = false;
  let panelAcknowledged = false;
  let panelFailed = false;
  let services: AppServices | undefined;

  async function acknowledgePanel(): Promise<void> {
    if (panelAcknowledged) return;
    panelAcknowledged = true;
    try {
      const { clearPanelStartup } = await import('../update/loaderConfirmation.ts');
      if (disposed || (await clearPanelStartup())) return;
    } catch {
      /* 说明页仍保留，失败时提供重新加载 */
    }
    if (!disposed) {
      panelFailed = true;
      notice('panelUnconfirmed');
    }
  }

  function notice(state: StartupNoticeState): void {
    startupOverlay.dismiss();
    root.render(
      createElement(
        StrictMode,
        null,
        createElement(StartupNotice, {
          state,
          onCommitted: state === 'panel' ? () => void acknowledgePanel() : undefined,
          onRetry: () => {
            if (startFailed || panelFailed || crashed) location.reload();
            else void mode.retry();
          },
        }),
      ),
    );
  }

  async function launch(): Promise<void> {
    if (starting || disposed) return;
    starting = true;
    startupOverlay.show(t('startup.loadingUi'));
    try {
      const [{ App }, { startAppServices }] = await appModules;
      if (disposed) return;
      startupOverlay.show(t('startup.loadingPrefs'));
      services = await startAppServices();
      if (disposed) {
        services.dispose();
        return;
      }
      off();
      mode.dispose();
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(CommittedRoot, {
            confirm: services.startup.confirm,
            children: createElement(App, { services }),
          }),
        ),
      );
    } catch (error) {
      if (!disposed) {
        recordError('start', error);
        startFailed = true;
        notice('startFailed');
      }
    }
  }

  function render(): void {
    if (disposed) return;
    const state = store.get(windowModeAtom);
    if (state === 'checking') startupOverlay.show(t('startup.checking'));
    else if (state === 'standalone' || state === 'preview') void launch();
    else notice(state);
  }
  const off = store.sub(windowModeAtom, render);
  render();
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      off();
      mode.dispose();
      releaseMenu();
      releaseShift();
      root.unmount();
      services?.dispose();
    },
  };
}
