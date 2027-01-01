import { Button, Field, makeStyles, Radio, RadioGroup, tokens } from '@fluentui/react-components';
import { ArrowDownload20Regular, Server20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useRef, type ReactNode } from 'react';
import { PLUGIN_RELEASES_PAGE, THEME_RELEASES_PAGE } from '../host/releasePages.ts';
import { useExternalLinks } from '../kit/external-link/ExternalLinkProvider.tsx';
import { useInsertMotion } from '../motion/useInsertMotion.ts';
import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { SettingsCard, type SettingsCardIds } from '../settings/SettingsCard.tsx';
import { SettingsRow } from '../settings/SettingsRow.tsx';
import { BackendStatusContext, UpdateSettingsContext } from '../settings/updateSettingsContext.ts';
import { UPDATE_MODES, type UpdateMode } from '../update/updatePrefs.ts';
import { updaterKey } from '../update/updater.ts';
import { MusicComponentsCard } from '../settings/MusicComponentsCard.tsx';
import {
  OnboardingModulesContext,
  OnboardingUpdateContext,
} from '../settings/onboarding/onboardingSlots.ts';
import { musicStatusKey } from '../playback/musicStatus.ts';
import { ChangelogDialog } from '../update/ChangelogDialog.tsx';
import { startupBlockAtom } from '../update/loaderConfirmation.ts';
import { themeLinksKey } from './changelogLinks.ts';
import { statusLine, updateLink } from './updateIntegration.ts';
import { backendBootstrapKey } from '../update/backendBootstrap.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { UPDATE_MODE_TEXT } from './updateModeText.ts';
import { UpdateRelay } from './UpdateRelay.tsx';
import { UpdateSection } from './UpdateSection.tsx';
import { pluginUpdaterKey } from '../update/pluginUpdater.ts';

/** 引导里的更新状态：查到新版本时可以直接下载，下好之后由引导之后的消息中心提醒重启 */
function UpdateStatusCard() {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const updater = useService(updaterKey);
  const links = useExternalLinks();
  const status = useAtomValueRawSync(updater.status);
  const block = useAtomValueRawSync(startupBlockAtom);
  const controls = useViewControlStyles();
  const buttonId = useId();
  const line = statusLine(status, t, locale, block);
  const link = updateLink(status, block);
  const busy =
    !link &&
    ['off', 'checking', 'downloading', 'installing', 'shared', 'maintenance'].includes(
      status.phase,
    );
  const action: { readonly label: MessageKey; readonly run: () => unknown } = link
    ? {
        label: link === 'plugin' ? 'update.openPluginReleases' : 'update.openReleases',
        run: () => links.open(link === 'plugin' ? PLUGIN_RELEASES_PAGE : THEME_RELEASES_PAGE),
      }
    : status.phase === 'available'
      ? {
          label: status.rollback ? 'update.rollbackInstall' : 'update.installNow',
          run: updater.install,
        }
      : status.phase === 'manual' && status.reason === 'state'
        ? { label: 'update.reset', run: updater.reset }
        : { label: 'update.checkNow', run: updater.check };
  return (
    <SettingsCard
      icon={<ArrowDownload20Regular />}
      title={t('update.statusTitle')}
      description={line.text}
      error={line.error}
    >
      {({ labelId, descriptionId }) =>
        status.phase === 'ready' || status.phase === 'replaced' ? null : (
          <Button
            id={buttonId}
            className={controls.field}
            disabledFocusable={busy}
            aria-labelledby={`${buttonId} ${labelId}`}
            aria-describedby={descriptionId}
            onClick={() => void action.run()}
          >
            {t(action.label)}
          </Button>
        )
      }
    </SettingsCard>
  );
}

/** 本地服务的准备状态，诊断信息里的行与引导的卡共用。前端没有携带本地服务描述时为 null，整项不显示 */
function useBackendStatus() {
  const t = useAtomValueRawSync(translateAtom);
  const backend = useService(backendBootstrapKey);
  const status = useAtomValueRawSync(backend.status);
  const controls = useViewControlStyles();
  if (status.phase === 'off') return null;
  const keys = {
    preparing: 'update.backendPreparing',
    installing: 'update.backendInstalling',
    connecting: 'update.backendConnecting',
    failed: 'update.backendFailed',
    unsupported: 'update.backendUnsupported',
  } as const;
  const description =
    status.phase === 'runtime'
      ? t('update.backendRuntime', { completed: status.completed, total: status.total })
      : status.phase === 'ready'
        ? t('update.backendReady', { version: status.version })
        : t(keys[status.phase]);
  return {
    description,
    error: status.phase === 'failed',
    feedback:
      status.phase === 'failed' ? (
        <details>
          <summary>{t('update.backendDetails')}</summary>
          <div>{status.detail}</div>
        </details>
      ) : undefined,
    control: ({ descriptionId }: SettingsCardIds) =>
      status.phase === 'failed' ? (
        <Button
          className={controls.field}
          aria-describedby={descriptionId}
          onClick={() => void backend.retry()}
        >
          {t('update.backendRetry')}
        </Button>
      ) : null,
  };
}

/** 就绪之后由诊断信息里的后端一行写版本与地址，这一行不再显示 */
function BackendStatusRow() {
  const t = useAtomValueRawSync(translateAtom);
  const { phase } = useAtomValueRawSync(useService(backendBootstrapKey).status);
  const status = useBackendStatus();
  if (!status || phase === 'ready') return null;
  return (
    <SettingsRow
      title={t('update.backendTitle')}
      description={status.description}
      error={status.error}
      feedback={status.feedback}
    >
      {status.control}
    </SettingsRow>
  );
}

/** 引导里的本地服务状态卡。随所在的一步出现时不播放动效，后来才开始准备的，按列表增加的方式播放进场动效 */
function BackendStatusCard() {
  const t = useAtomValueRawSync(translateAtom);
  const status = useBackendStatus();
  const shownWithStep = useRef(status !== null);
  const insert = useInsertMotion<HTMLDivElement>(!shownWithStep.current);
  if (!status) return null;
  return (
    <div ref={insert}>
      <SettingsCard
        icon={<Server20Regular />}
        title={t('update.backendTitle')}
        description={status.description}
        error={status.error}
        feedback={status.feedback}
      >
        {status.control}
      </SettingsCard>
    </div>
  );
}

const useOnboardingStyles = makeStyles({
  // 组名与上面的托盘卡隔开，不挨着卡片的间距
  mode: { paddingTop: tokens.spacingVerticalM },
  option: { display: 'flex', flexDirection: 'column' },
  hint: {
    color: tokens.colorNeutralForeground4,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
});

/**
 * 引导里的本地服务与在线音乐模块。模块由本地服务下载：它还在准备时模块卡写明在等，连上后列出各包
 * 前端没有携带本地服务、或本机用不了时不出模块卡；开发服务器自己接上后端，读得到状态就出
 */
function OnboardingModules() {
  const backend = useService(backendBootstrapKey);
  const { phase } = useAtomValueRawSync(backend.status);
  const connected = useAtomValueRawSync(useService(musicStatusKey).state).status === 'ready';
  return (
    <>
      <BackendStatusCard />
      {(connected || (phase !== 'off' && phase !== 'unsupported')) && (
        <MusicComponentsCard waiting={!connected && phase !== 'ready'} />
      )}
    </>
  );
}

/**
 * 引导里的更新配置：变更策略即时持久化，选择定时提醒或自动下载时触发即时检查。
 * 触发首次检查后挂载更新状态卡片，后续切回手动检查仍持续保留
 */
function OnboardingUpdate() {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const updater = useService(updaterKey);
  const mode = useAtomValueRawSync(updater.mode);
  const status = useAtomValueRawSync(updater.status);
  const block = useAtomValueRawSync(startupBlockAtom);
  const classes = useOnboardingStyles();
  const off = status.phase === 'off';
  const checked =
    !off && !(status.phase === 'idle' && status.checkedAt === null && !status.failure);
  // 初始已触发检查时直接展示，由用户操作触发时执行排版让位与淡入过渡
  const shownWithStep = useRef(checked);
  const insert = useInsertMotion<HTMLDivElement>(!shownWithStep.current);
  const choose = async (value: UpdateMode) => {
    if ((await updater.setMode(value)) && value !== 'off') await updater.check();
  };
  return (
    <>
      <Field
        className={classes.mode}
        label={{ children: t('update.modeTitle'), weight: 'semibold' }}
        hint={off ? statusLine(status, t, locale, block).text : undefined}
      >
        <RadioGroup
          value={mode}
          disabled={off}
          onChange={(_, data) => {
            const value = UPDATE_MODES.find((item) => item === data.value);
            if (value) void choose(value);
          }}
        >
          {UPDATE_MODES.map((value) => (
            <Radio
              key={value}
              value={value}
              label={
                <span className={classes.option}>
                  <span>{t(UPDATE_MODE_TEXT[value].label)}</span>
                  <span className={classes.hint}>{t(UPDATE_MODE_TEXT[value].description)}</span>
                </span>
              }
            />
          ))}
        </RadioGroup>
      </Field>
      {checked && (
        <div ref={insert}>
          <UpdateStatusCard />
        </div>
      )}
    </>
  );
}

/** 把更新的界面放进设置页与引导的插槽；更新服务实例由装配层提供 */
export function UpdateRoot({ children }: { readonly children: ReactNode }) {
  const relay = useAtomValueRawSync(useService(pluginUpdaterKey).relay.status).phase;
  const links = useService(themeLinksKey);
  return (
    <UpdateSettingsContext value={<UpdateSection />}>
      <BackendStatusContext value={<BackendStatusRow />}>
        <OnboardingUpdateContext value={<OnboardingUpdate />}>
          <OnboardingModulesContext value={<OnboardingModules />}>
            {children}
            {/* 每换一个版本都会弹出更新内容，中间几步先不出 */}
            {relay !== 'reading' && relay !== 'running' && <ChangelogDialog links={links} />}
            <UpdateRelay />
          </OnboardingModulesContext>
        </OnboardingUpdateContext>
      </BackendStatusContext>
    </UpdateSettingsContext>
  );
}
