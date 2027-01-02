import metadata from '../../package.json' with { type: 'json' };
import { coverStatsText } from '../diagnostics/coverStats.ts';
import { reportText } from '../diagnostics/eventLog.ts';
import { musicStatsText } from '../diagnostics/musicStats.ts';
import { diagnosticText, type Diagnostics } from '../host/hostInfo.ts';
import { isNightlyVersion } from '../kit/nightlyVersion.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import {
  statusSource,
  type MusicStatus,
  type MusicStreamFailure,
} from '../server/musicProtocol.ts';

/** 主题自己的版本号，与 package.json 的 `version` 是同一个数 */
export const THEME_VERSION = metadata.version;

/** 许可全文的网址：主题以 AGPL-3.0-only 发布 */
export const LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html';

export const PROJECT_URL = 'https://github.com/NereaFantasia/foo-webview-default-theme';

/** 使用教程的网址，`heading` 是要定位到的小节标题。每日构建打开自己那一版，新功能的说明只在其中 */
export function guideUrl(language: string, heading = '', version = THEME_VERSION): string {
  const branch = isNightlyVersion(version) ? 'nightly' : 'main';
  const file = language === 'en' ? 'GUIDE.md' : 'GUIDE.zh-CN.md';
  const anchor = heading && `#${encodeURIComponent(heading.toLowerCase().replaceAll(' ', '-'))}`;
  return `${PROJECT_URL}/blob/${branch}/${file}${anchor}`;
}

/**
 * 「复制」放进剪贴板的文字：第一行是主题的版本，后面是 foobar2000 与组件的诊断信息。不随界面语言变：
 * 贴进问题报告里给维护者看，一种写法好认
 */
export function versionReport(diagnostics: Diagnostics): string {
  return [`foo-webview-default-theme ${THEME_VERSION}`, diagnosticText(diagnostics)].join('\n');
}

/** 复制那一刻窗口与界面的现状：高分屏、缩放、深浅这类版式问题要靠它对上 */
export interface WindowSnapshot {
  readonly width: number;
  readonly height: number;
  /** 设备像素比，可能带浮点误差 */
  readonly ratio: number;
  readonly scheme: string;
  readonly locale: string;
  readonly userAgent: string;
}

/** 运行日志头里的一行现状；浏览器标识里认得出 WebView2 的 Edge 内核时带上它的主版本 */
export function windowStateText(snapshot: WindowSnapshot): string {
  const { width, height, ratio, scheme, locale, userAgent } = snapshot;
  const edge = /Edg\/(\d+)/.exec(userAgent)?.[1];
  return `[state] viewport=${width}x${height}@${Math.round(ratio * 100) / 100} scheme=${scheme} locale=${locale}${edge ? ` runtime=Edge ${edge}` : ''}`;
}

/**
 * 「复制运行日志」放进剪贴板的文字：版本信息、可选的现状行、本次运行的封面加载计数、`sections` 各行，再加
 * 内存里的日志。还没读到宿主版本时（启动失败页）头里只有主题版本与浏览器标识；没加载过封面时不写计数
 */
export function runtimeLogReport(
  diagnostics: Diagnostics | null,
  state?: string,
  sections: readonly string[] = [],
): string {
  const head = diagnostics
    ? versionReport(diagnostics)
    : `foo-webview-default-theme ${THEME_VERSION}\nuser agent: ${navigator.userAgent}`;
  return reportText([head, state, coverStatsText(), ...sections].filter(Boolean).join('\n'));
}

/** 运行日志报告里要读别的业务的几行（媒体库、fb2k 的封面设置、后端输出），由 `app/` 装配 */
export interface RuntimeReportSources {
  /** 复制时现取；读不到的部分写明读不到，不拒绝 */
  sections(): Promise<readonly string[]>;
}

export const runtimeReportKey = serviceKey<RuntimeReportSources>('runtimeReport');

/** 关于页「诊断信息」里在线音乐服务此刻的状态 */
export interface MusicServiceSnapshot {
  /** 已连上的后端端口；没连上时为 null */
  readonly port: number | null;
  /** 后端最近一次答的健康检查；还没答过时为 null */
  readonly health: { readonly version: string; readonly runtime: string } | null;
  /** 后端的在线音乐状态；还没读到时为 null */
  readonly music: MusicStatus | null;
  /** 各模块正在用的版本，按模块名；问不到或开发时没有登记的不列 */
  readonly versions: Readonly<Record<string, string>>;
  /** 页面载入以来最后一次播放失败 */
  readonly lastFailure: MusicStreamFailure | null;
  /** 页面留着的最近几次播放失败，按平台与错误码计次 */
  readonly failures?: readonly MusicStreamFailure[];
}

/**
 * 「诊断信息」的「复制」里在线音乐服务的几行，不随界面语言变。不含令牌、Cookie、网易云昵称与
 * lxserver 的地址：问题报告可能贴在公开的地方
 */
export function musicServiceReport(snapshot: MusicServiceSnapshot): string {
  const { port, health, music, versions, lastFailure } = snapshot;
  const versioned = (text: string, module: string) =>
    versions[module] ? `${text} ${versions[module]}` : text;
  const lines = [
    port === null
      ? 'backend: not connected'
      : `backend: connected 127.0.0.1:${port}${health ? `, ${health.version}, Node ${health.runtime}` : ''}`,
  ];
  if (music) {
    const account = statusSource(music, 'wy')?.account ? 'signed in' : 'signed out';
    lines.push(
      `netease: ${versioned(music.ncm, 'ncm')}, ${account}, unblock ${music.unblock ? 'on' : 'off'}`,
    );
    if (music.lx !== 'unconfigured') {
      const platforms = music.sources
        .filter((source) => source.module === 'lxserver' && !source.unavailable)
        .map((source) => source.platform);
      lines.push(
        `lxserver: ${versioned(music.lx, 'lxserver')}, platforms ${platforms.join(' ') || 'none'}`,
      );
    }
    for (const source of music.sources) {
      if (source.module === 'ncm' || source.module === 'lxserver') continue;
      const signed = source.account ? 'signed in' : 'signed out';
      lines.push(`${versioned(source.module, source.module)}: ${source.platform}, ${signed}`);
    }
  }
  if (lastFailure) {
    const { ref, code, at } = lastFailure;
    lines.push(`last failure: ${ref.platform}:${ref.id} ${code} ${new Date(at).toISOString()}`);
  }
  const counts = new Map<string, number>();
  for (const { ref, code } of snapshot.failures ?? []) {
    const key = `${ref.platform}:${code}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (counts.size > 0)
    lines.push(
      `stream failures: ${[...counts].map(([key, n]) => `${key}=${String(n)}`).join(' ')}`,
    );
  const requests = musicStatsText();
  if (requests) lines.push(requests);
  return lines.join('\n');
}

/**
 * 卸载对话框里出哪几个勾选框：`favorites` 是这个包所提供平台的收藏数，有收藏时出「同时删除收藏」；
 * 托管的 lxserver 有导入的音源时出「同时删除导入的音源」
 */
export function uninstallChoices(
  component: string,
  favorites: number,
  sources: number,
): { readonly favorites: boolean; readonly sources: boolean } {
  return { favorites: favorites > 0, sources: component === 'lxserver' && sources > 0 };
}
