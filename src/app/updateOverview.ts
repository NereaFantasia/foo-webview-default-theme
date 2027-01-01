import { dateFormat } from '../i18n/formats.ts';
import type { Translate } from '../i18n/translate.ts';
import {
  MUSIC_MODULES,
  type MusicComponentsState,
  type MusicModule,
} from '../playback/musicComponents.ts';
import { componentOf, type NcmComponentState } from '../server/ncmComponent.ts';
import type { PluginTransactionStatus } from '../server/pluginProtocol.ts';
import type { StartupBlock } from '../update/loaderConfirmation.ts';
import type { PluginUpdateStatus } from '../update/pluginUpdater.ts';
import { amountText, themeProgressText } from '../update/progressText.ts';
import type { StepProgress } from '../update/releaseFetch.ts';
import { unfinished, type UpdateStatus } from '../update/updater.ts';
import { statusLine, updateLink } from './updateIntegration.ts';

/** 更新页顶部的按键能做的事 */
export type OverviewAction =
  | 'check'
  | 'install'
  | 'all'
  | 'component'
  | 'modules'
  | 'rollback'
  | 'restart'
  | 'reset'
  | 'recovery'
  | 'themePage'
  | 'pluginPage';

export interface OverviewHead {
  readonly tone: 'idle' | 'current' | 'available' | 'error';
  readonly title: string;
  readonly line?: string;
  /** 正在进行，量得到时另有 `progress` */
  readonly busy?: true;
  readonly progress?: StepProgress;
  readonly primary?: OverviewAction;
  readonly others?: readonly OverviewAction[];
}

/** 主题或组件的一行 */
export interface OverviewPart {
  readonly to?: string;
  /** 右端的短状态 */
  readonly state?: string;
  /** 版本下面的一句说明 */
  readonly hint?: string;
  readonly error?: boolean;
  /** 失败的原话，展开才看得到 */
  readonly detail?: string;
}

/** 一个可以更新或换回正式版的在线音乐模块 */
export interface ModuleUpdate {
  readonly name: MusicModule;
  readonly from: string;
  readonly update: NcmComponentState;
  readonly revert: boolean;
}

export function moduleUpdates(state: MusicComponentsState): readonly ModuleUpdate[] {
  if (state.status !== 'ready') return [];
  return MUSIC_MODULES.flatMap((name) => {
    const { installed, update, revert = false } = componentOf(state.components, name);
    return update ? [{ name, from: installed ?? '', update, revert }] : [];
  });
}

export function moduleRunning({ update }: ModuleUpdate): boolean {
  return update.phase === 'downloading' || update.phase === 'installing';
}

export interface OverviewInput {
  readonly t: Translate;
  readonly locale: string;
  readonly theme: UpdateStatus;
  readonly component: PluginUpdateStatus;
  readonly block: StartupBlock | null;
  readonly modules: readonly ModuleUpdate[];
}

/** 组件事务已有结果，或还没有开始替换文件 */
const SETTLED: readonly PluginTransactionStatus['phase'][] = [
  'committed',
  'rolledBack',
  'cancelled',
  'prepared',
];

/** 主题有新版本，不论现在能不能直接装；换回较低的正式版不算 */
function newTheme(theme: UpdateStatus): boolean {
  return (
    (theme.phase === 'available' || (theme.phase === 'blocked' && theme.limit === 'plugin')) &&
    !theme.rollback
  );
}

/** 组件有新版本可装；换回较低的正式版与装过而没成的不算 */
function newComponent(component: PluginUpdateStatus): boolean {
  return component.phase === 'available' && !component.rollback && component.failure === undefined;
}

/** 主题重启生效之后，要不要接着更新组件 */
export function componentAfterRestart(component: PluginUpdateStatus): boolean {
  return component.phase === 'blocked' && component.reason === 'pending'
    ? component.version !== undefined
    : newComponent(component);
}

export function themePart({ t, locale, theme }: OverviewInput): OverviewPart {
  switch (theme.phase) {
    case 'available':
      return { to: theme.version, ...(!theme.rollback && { state: t('update.partAvailable') }) };
    case 'ready':
      return { to: theme.version, state: t('update.partPending') };
    case 'downloading':
    case 'installing': {
      const { progress, version } = theme;
      return {
        to: version,
        ...(progress?.total && {
          state: amountText(locale, progress, theme.phase === 'downloading'),
        }),
      };
    }
    case 'blocked':
      if (theme.rollback) return { to: theme.latest };
      return {
        to: theme.latest,
        ...(theme.limit === 'plugin' && { state: t('update.logPlugin') }),
      };
    case 'idle':
      return !theme.failure && theme.checkedAt !== null ? { state: t('update.partCurrent') } : {};
    case 'replaced':
      return { state: t('update.partPending') };
    case 'maintenance':
    case 'off':
    case 'checking':
    case 'manual':
    case 'shared':
      return {};
  }
}

export function componentPart({ t, locale, theme, component }: OverviewInput): OverviewPart {
  switch (component.phase) {
    case 'off':
    case 'checking':
      return {};
    case 'current':
      return { state: t('update.partCurrent') };
    case 'available':
      if (component.failure !== undefined)
        return {
          to: component.version,
          hint: t('update.pluginInstallFailed', { version: component.version }),
          error: true,
          detail: component.failure,
        };
      return {
        to: component.version,
        ...(!component.rollback && {
          state: t(theme.phase === 'ready' ? 'update.partPending' : 'update.partAvailable'),
        }),
      };
    case 'downloading':
      return {
        to: component.version,
        ...(component.progress?.total && { state: amountText(locale, component.progress, true) }),
      };
    case 'preparing':
    case 'restarting':
      return { to: component.version };
    case 'failed':
      return { hint: t('update.pluginFailed'), error: true, detail: component.detail };
    case 'blocked':
      if (component.reason === 'pending')
        return component.version
          ? { to: component.version, state: t('update.partPending') }
          : { state: t('update.partCurrent') };
      return {
        hint: t(
          component.reason === 'backend'
            ? 'update.pluginNeedsBackend'
            : 'update.pluginIncompatible',
        ),
      };
    case 'transaction': {
      const { phase, error } = component.transaction;
      const detail = error ? { detail: error } : {};
      if (phase === 'committed') return { state: t('update.partCurrent') };
      if (phase === 'rolledBack')
        return { hint: t('update.pluginRolledBack'), error: true, ...detail };
      if (phase === 'needsRepair')
        return { hint: t('update.pluginNeedsRepair'), error: true, ...detail };
      if (phase === 'cancelled') return { hint: t('update.pluginCancelled'), ...detail };
      return {
        hint: t(phase === 'prepared' ? 'update.pluginPrepared' : 'update.pluginUnfinished'),
      };
    }
  }
}

export function modulePart({ t, locale }: OverviewInput, module: ModuleUpdate): OverviewPart {
  const { update, revert } = module;
  const to = update.package?.version;
  if (update.failure)
    return {
      to,
      hint: t(
        update.failure === 'load' ? 'online.updateUnloadable' : `online.failure.${update.failure}`,
      ),
      error: true,
    };
  switch (update.phase) {
    case 'missing':
      return { to, ...(!revert && { state: t('update.partAvailable') }) };
    case 'downloading':
      return {
        to,
        state: amountText(
          locale,
          { done: update.received, total: update.package?.size ?? 0 },
          true,
        ),
      };
    case 'installing':
      return { to, state: t('online.componentInstalling') };
    case 'installed':
      return { to, state: t('update.partPending') };
  }
}

/** 正在下载或安装的模块合起来的进度 */
function modulesHead({ t, modules }: OverviewInput): OverviewHead | null {
  const running = modules.filter(moduleRunning);
  if (!running.length) return null;
  const sum = (of: (update: NcmComponentState) => number) =>
    running.reduce((total, { update }) => total + of(update), 0);
  const total = sum((update) => update.package?.size ?? 0);
  const done = sum((update) =>
    update.phase === 'installing' ? (update.package?.size ?? 0) : update.received,
  );
  return {
    tone: 'available',
    title: t('update.headDownloading'),
    busy: true,
    ...(total && { progress: { done, total } }),
  };
}

/** 换回正式版：组件也是每日构建时，先要有可换回的组件才能开始 */
function rollbackHead({ t, theme, component, modules }: OverviewInput): OverviewHead | null {
  const waiting = theme.phase === 'blocked' && theme.rollback === true;
  const ready = theme.phase === 'available' && theme.rollback === true;
  const offered = component.phase === 'available' && component.rollback === true;
  const reverts = modules.some(({ update, revert }) => revert && update.phase === 'missing');
  if (!waiting && !ready && !offered && !reverts) return null;
  const head: OverviewHead = {
    tone: 'current',
    title: t('update.headNightly'),
    others: ['check'],
  };
  if (waiting && !offered)
    return { ...head, line: t('update.rollbackPlugin', { version: theme.latest }) };
  const version = ready ? theme.version : waiting ? theme.latest : '';
  if (!version)
    return {
      ...head,
      line: t(offered ? 'update.headRollbackComponent' : 'update.headRollbackModules'),
      primary: 'rollback',
    };
  return { ...head, line: t('update.headRollback', { version }), primary: 'rollback' };
}

function availableHead({ t, theme, component, modules }: OverviewInput): OverviewHead | null {
  const [forTheme, forComponent] = [newTheme(theme), newComponent(component)];
  const forModules = modules.filter(({ update, revert }) => !revert && update.phase === 'missing');
  const count = Number(forTheme) + Number(forComponent) + forModules.length;
  if (count === 0) return null;
  const head = { tone: 'available', others: ['check'] } as const;
  if (count > 1) return { ...head, title: t('update.manyAvailable', { count }), primary: 'all' };
  const title = t('update.oneAvailable');
  if (forComponent) return { ...head, title, primary: 'component' };
  if (forModules.length) return { ...head, title, primary: 'modules' };
  if (theme.phase !== 'blocked') return { ...head, title, primary: 'install' };
  const required = (theme.pluginRange ?? '').replace(/^>=/, '');
  return {
    ...head,
    title,
    line: t('update.blockedPlugin', { latest: theme.latest, required }),
    primary: 'pluginPage',
  };
}

/** 更新页顶部写的状态与能做的事。主题与组件同时有话要说时，正在进行的在前，其次是要用户处理的 */
export function overviewHead(input: OverviewInput): OverviewHead {
  const { t, locale, theme, component, block } = input;
  const line = statusLine(theme, t, locale, block).text;
  const link = updateLink(theme, block);
  const page = link && ({ primary: link === 'plugin' ? 'pluginPage' : 'themePage' } as const);

  // 启动确认还没有结束时没有原因可写
  if (theme.phase === 'off')
    return line
      ? { tone: 'idle', title: t('update.headOff'), line, ...page }
      : { tone: 'idle', title: t('update.notChecked') };
  if (component.phase === 'preparing')
    return {
      tone: 'available',
      title: t('update.headComponent'),
      line: t('update.pluginPreparing', { version: component.version }),
      busy: true,
    };
  if (component.phase === 'restarting')
    return {
      tone: 'available',
      title: t('update.headComponent'),
      line: t('update.pluginRestarting'),
      busy: true,
    };
  if (component.phase === 'transaction' && !SETTLED.includes(component.transaction.phase)) {
    const broken = component.transaction.phase === 'needsRepair';
    return {
      tone: broken ? 'error' : 'idle',
      title: t(broken ? 'update.pluginNeedsRepair' : 'update.pluginUnfinished'),
      others: ['recovery'],
    };
  }
  switch (theme.phase) {
    case 'maintenance':
      return { tone: 'available', title: t('update.headComponent'), line, busy: true };
    case 'shared':
      return { tone: 'idle', title: t('update.headOff'), line };
    case 'manual':
      return theme.reason === 'state'
        ? { tone: 'error', title: t('update.headOff'), line, primary: 'reset' }
        : { tone: 'error', title: t('update.headManual'), line, ...page };
    case 'replaced':
      return { tone: 'available', title: t('update.headReady'), line, primary: 'restart' };
    case 'checking':
      return { tone: 'idle', title: t('update.checking'), busy: true, others: ['check'] };
    case 'downloading':
    case 'installing':
      return {
        tone: 'available',
        title: t(
          theme.phase === 'downloading' ? 'update.headDownloading' : 'update.headInstalling',
        ),
        line: themeProgressText(t, locale, theme) ?? undefined,
        busy: true,
        ...(theme.progress?.total && { progress: theme.progress }),
      };
    case 'ready':
      return {
        tone: 'available',
        title: t('update.headReady'),
        line: unfinished(theme)
          ? t('update.restartMore')
          : componentAfterRestart(component)
            ? t('update.restartTwice')
            : line,
        primary: 'restart',
      };
    case 'blocked':
      if (theme.limit !== 'plugin')
        return { tone: 'error', title: t('update.headManual'), line, ...page };
      break;
    case 'idle':
    case 'available':
  }
  if (component.phase === 'downloading')
    return {
      tone: 'available',
      title: t('update.headDownloading'),
      line: component.progress?.total
        ? t('update.downloadingAmount', {
            version: component.version,
            amount: amountText(locale, component.progress, true),
          })
        : t('update.downloading', { version: component.version }),
      busy: true,
      ...(component.progress?.total && { progress: component.progress }),
    };
  const downloading = modulesHead(input);
  if (downloading) return downloading;
  if (component.phase === 'checking')
    return { tone: 'idle', title: t('update.checking'), busy: true, others: ['check'] };
  const offered = rollbackHead(input) ?? availableHead(input);
  if (offered) return offered;
  if (theme.phase === 'idle' && theme.failure)
    return { tone: 'error', title: t('update.headFailed'), line, others: ['check'] };
  const part = componentPart(input);
  if (part.error)
    return {
      tone: 'error',
      title: t('update.headComponentFailed'),
      line: part.hint,
      ...(component.phase === 'available' && { primary: 'component' }),
      others: component.phase === 'transaction' ? ['recovery', 'check'] : ['check'],
    };
  if (input.modules.some(({ update }) => update.phase === 'installed'))
    return {
      tone: 'available',
      title: t('update.headReady'),
      line: t('update.modulesReady'),
      primary: 'restart',
    };
  if (theme.phase !== 'idle' || theme.checkedAt === null)
    return { tone: 'idle', title: t('update.notChecked'), others: ['check'] };
  const today = new Date().toDateString() === new Date(theme.checkedAt).toDateString();
  const time = dateFormat(locale, {
    ...(!today && { month: 'long', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
  return {
    tone: 'current',
    title: t('update.allCurrent'),
    line: t('update.lastChecked', { time: time.format(theme.checkedAt) }),
    others: ['check'],
  };
}
