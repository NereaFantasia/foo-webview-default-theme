import type { Translate } from '../i18n/translate.ts';
import type { PluginUpdateStatus } from '../update/pluginUpdater.ts';
import type { StepProgress } from '../update/releaseFetch.ts';
import type { RelayStatus } from '../update/updateRelay.ts';
import type { UpdateStatus } from '../update/updater.ts';

export interface RelayStep {
  readonly id: string;
  readonly label: string;
  readonly state: 'done' | 'active' | 'waiting';
  /** 只有进行中且量得到时才有 */
  readonly progress?: StepProgress;
  /** `progress` 按字节计，其余按百分比写 */
  readonly bytes?: true;
}

function themeStep(status: UpdateStatus): string {
  if (status.phase === 'downloading') return 'download';
  if (status.phase === 'installing') return status.backend ? 'service' : 'install';
  return 'check';
}

/** 这次启动到下一次重启之间的各步。下一步换主题还是换组件，检查之后才知道，两种情形的步骤不同 */
export function relaySteps(
  t: Translate,
  relay: Extract<RelayStatus, { phase: 'running' }>,
  theme: UpdateStatus,
  component: PluginUpdateStatus,
): readonly RelayStep[] {
  const { stage } = relay;
  const forComponent = stage === 'component' || stage === 'install';
  const status = forComponent ? component : theme;
  // 版本号查到之前不写
  const version = ('version' in status && status.version) || '';
  const steps: [id: string, label: string][] = [
    ['check', t('update.stepCheck')],
    ...(forComponent
      ? ([
          ['download', t('update.stepComponent', { version }).trim()],
          ['prepare', t('update.stepPrepare')],
        ] as [string, string][])
      : ([
          ['download', t('update.stepTheme', { version }).trim()],
          ['install', t('update.stepInstall')],
          ['service', t('update.stepService')],
        ] as [string, string][])),
    ['restart', t('update.stepRestart')],
  ];
  if (relay.confirmed || stage === 'confirm') steps.unshift(['confirm', t('update.stepConfirm')]);

  let active: string;
  if (stage === 'confirm' || stage === 'restart') active = stage;
  else if (stage === 'theme') active = themeStep(theme);
  else if (stage === 'component') active = component.phase === 'downloading' ? 'download' : 'check';
  else
    active =
      component.phase === 'restarting' || component.phase === 'transaction' ? 'restart' : 'prepare';
  const at = steps.findIndex(([id]) => id === active);
  const progress = 'progress' in status ? status.progress : undefined;
  return steps.map(([id, label], index) => ({
    id,
    label,
    state: index < at ? 'done' : index === at ? 'active' : 'waiting',
    ...(index === at && progress && { progress }),
    ...(id === 'download' && { bytes: true }),
  }));
}

/** 各步等分，进行中的一步按它自己的进度计，答 0 到 1 */
export function relayFraction(steps: readonly RelayStep[]): number {
  const done = steps.filter((step) => step.state === 'done').length;
  const progress = steps.find((step) => step.state === 'active')?.progress;
  return (done + (progress?.total ? progress.done / progress.total : 0)) / steps.length;
}
