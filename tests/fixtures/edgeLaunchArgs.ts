/** Playwright 自带的禁用项，取自 playwright-core 的 chromiumSwitches.ts，升级 Playwright 时对照更新 */
const PLAYWRIGHT_DISABLED_FEATURES = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'DialMediaRouteProvider',
  'GlobalMediaControls',
  'HttpsUpgrades',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'ThirdPartyStoragePartitioning',
  'BlockOriginHeaderModificationOnRedirect',
  'Translate',
  'AutoDeElevate',
  'OptimizationHints',
  'msForceBrowserSignIn',
  'msEdgeUpdateLaunchServicesPreferredVersion',
];

/**
 * 用 Playwright 启动本机 Edge 时附加的参数，关闭 Edge 向 Windows 登记标签页的功能 `msWindowTabManagerPublic`
 *
 * 登记后，资源管理器为每个标签页建一个不可见的窗口，无头模式也不例外。浏览器关闭后这些窗口仍然保留，
 * 每个约占 6 个 GDI 对象，而一个进程的上限是 10000 个
 *
 * Chromium 只采用最后一个 `--disable-features`，因此这里要包含 Playwright 自带的禁用项
 */
export const EDGE_LAUNCH_ARGS = [
  `--disable-features=${[...PLAYWRIGHT_DISABLED_FEATURES, 'msWindowTabManagerPublic'].join(',')}`,
];
