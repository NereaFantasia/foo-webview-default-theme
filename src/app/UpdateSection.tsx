import {
  Badge,
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  ArrowClockwise24Regular,
  ArrowDownload24Regular,
  ArrowSync24Regular,
  Box20Regular,
  Branch20Regular,
  CalendarClock20Regular,
  Checkmark24Regular,
  Color20Regular,
  ErrorCircle24Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { diagnosticsAtom } from '../host/infoCenter.ts';
import { PLUGIN_RELEASES_PAGE, THEME_RELEASES_PAGE } from '../host/releasePages.ts';
import type { MessageKey } from '../i18n/en.ts';
import { dateFormat } from '../i18n/formats.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { useExternalLinks } from '../kit/external-link/ExternalLinkProvider.tsx';
import { ProgressBar } from '../kit/ProgressBar.tsx';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { MODULE_NAMES, musicComponentsKey } from '../playback/musicComponents.ts';
import { runtimeLogReport, THEME_VERSION } from '../settings/about.ts';
import { ModuleIcon } from '../settings/ModuleIcon.tsx';
import { SettingsCard } from '../settings/SettingsCard.tsx';
import { SettingsSaveNotice } from '../settings/SettingsSaveNotice.tsx';
import { SettingsSelect } from '../settings/SettingsSelect.tsx';
import { SettingsSubheading } from '../settings/SettingsSubheading.tsx';
import { useCopyAction } from '../settings/useCopyAction.ts';
import { useSettingsLayout } from '../settings/useSettingsLayout.ts';
import { VersionChange } from '../settings/VersionChange.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { notesFor } from '../update/changelog.ts';
import { LogCover, type LogTools } from '../update/ChangelogBody.tsx';
import { changelogViewKey } from '../update/changelogView.ts';
import { PLUGIN_COMPONENT } from '../update/contract.ts';
import { confirmedStartupAtom, startupBlockAtom } from '../update/loaderConfirmation.ts';
import { pluginUpdaterKey } from '../update/pluginUpdater.ts';
import {
  UPDATE_CHANNEL,
  UPDATE_CHANNELS,
  UPDATE_MODE,
  UPDATE_MODES,
} from '../update/updatePrefs.ts';
import { unfinished, updaterKey } from '../update/updater.ts';
import {
  componentAfterRestart,
  componentPart,
  modulePart,
  moduleRunning,
  moduleUpdates,
  overviewHead,
  themePart,
  type OverviewAction,
  type OverviewHead,
  type OverviewPart,
} from './updateOverview.ts';
import { UPDATE_MODE_TEXT } from './updateModeText.ts';
import styles from './UpdateSection.module.css';

const ACTION_TEXT: Readonly<Record<OverviewAction, MessageKey>> = {
  check: 'update.checkNow',
  install: 'update.installNow',
  all: 'update.updateAll',
  component: 'update.pluginInstall',
  modules: 'update.installNow',
  rollback: 'update.rollbackAll',
  restart: 'update.restartNow',
  reset: 'update.reset',
  recovery: 'update.pluginRecovery',
  themePage: 'update.openReleases',
  pluginPage: 'update.openPluginReleases',
};
const TONE_ICONS: Readonly<Record<OverviewHead['tone'], ReactElement>> = {
  idle: <ArrowSync24Regular />,
  current: <Checkmark24Regular />,
  available: <ArrowDownload24Regular />,
  error: <ErrorCircle24Regular />,
};

/** 设置页里各处的更新状态，主题与组件一起看 */
function useOverviewInput() {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const theme = useAtomValueRawSync(useService(updaterKey).status);
  const component = useAtomValueRawSync(useService(pluginUpdaterKey).status);
  const modules = moduleUpdates(useAtomValueRawSync(useService(musicComponentsKey).state));
  const block = useAtomValueRawSync(startupBlockAtom);
  return { t, locale, theme, component, block, modules };
}

function Part({
  icon,
  name,
  from,
  part,
}: {
  readonly icon: ReactElement;
  readonly name: string;
  readonly from: string;
  readonly part: OverviewPart;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const diagnostics = useAtomValueRawSync(diagnosticsAtom);
  const { outcome, copy } = useCopyAction();
  return (
    <li className={styles.part}>
      {icon}
      <div>
        <div className={styles.name}>{name}</div>
        <VersionChange from={from} to={part.to} />
        {part.hint && (
          <div className={styles.hint} data-error={part.error || undefined}>
            {part.hint}
          </div>
        )}
        {part.detail && (
          <div className={styles.detail}>
            <details>
              <summary>{t('update.backendDetails')}</summary>
              <div>{part.detail}</div>
            </details>
            <Button
              className={controls.field}
              size="small"
              onClick={() => void copy(runtimeLogReport(diagnostics))}
            >
              {t(
                outcome === 'copied'
                  ? 'settings.copied'
                  : outcome === 'failed'
                    ? 'settings.copyFailed'
                    : 'update.copyLog',
              )}
            </Button>
          </div>
        )}
      </div>
      <span className={styles.state}>{part.state}</span>
    </li>
  );
}

/** 安装组件会退出 foobar2000，先征求同意 */
function ComponentDialog({
  offer,
  onClose,
}: {
  readonly offer: { readonly version: string; readonly sha256: string } | null;
  readonly onClose: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(pluginUpdaterKey);
  const theme = useAtomValueRawSync(useService(updaterKey).status);
  const controls = useViewControlStyles();
  return (
    <Dialog
      open={offer !== null}
      modalType="alert"
      onOpenChange={(_, data) => {
        if (!data.open) onClose();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {t('update.pluginConfirmTitle', { version: offer?.version ?? '' })}
          </DialogTitle>
          <DialogContent>
            <p>{t('update.pluginConfirmScope')}</p>
            <p>{t('update.pluginConfirmRisk')}</p>
            {unfinished(theme) && <p>{t('update.pluginConfirmNext')}</p>}
          </DialogContent>
          <DialogActions>
            <Button
              appearance="primary"
              icon={<ArrowClockwise16Regular />}
              onClick={() => {
                onClose();
                if (offer) void service.install(offer.sha256);
              }}
            >
              {t('update.pluginInstall')}
            </Button>
            <Button className={controls.field} data-dialog-focus onClick={onClose}>
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** 更新状态、能做的事，以及主题与组件各自的版本 */
export function UpdateOverview() {
  const input = useOverviewInput();
  const { t, theme, component } = input;
  const store = useStore();
  const updater = useService(updaterKey);
  const service = useService(pluginUpdaterKey);
  const modules = useService(musicComponentsKey);
  const links = useExternalLinks();
  const startup = useAtomValueRawSync(confirmedStartupAtom);
  const diagnostics = useAtomValueRawSync(diagnosticsAtom);
  const plugin = startup?.plugin ?? diagnostics?.pluginVersion;
  const controls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  const titleId = useId();
  const [offer, setOffer] = useState<{ version: string; sha256: string } | null>(null);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  /** 点过的动作还没有做完。「全部更新」分几步，步骤之间状态会短暂回到可更新，不能再点一次 */
  const [acting, setActing] = useState(false);
  // 卸载后丢弃迟到的应答
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => modules.refresh(), [modules]);
  useEffect(() => setFailed(null), [theme, component]);

  const head = overviewHead(input);
  const settle = (done: boolean, reason: MessageKey) => {
    if (alive.current) setFailed(done ? null : reason);
  };
  const restart = async () =>
    settle(
      await updater.restart(componentAfterRestart(store.get(service.status))),
      'update.restartFailed',
    );
  const askComponent = () => {
    if (component.phase === 'available') setOffer(component);
  };
  const updateTheme = () => updater.install();
  /** 下载全部可换的模块，等它们都有结果；换上要等下次启动 */
  const updateModules = async () => {
    for (const { name, update } of input.modules)
      if (update.phase === 'missing') await modules.install(name);
    await new Promise<void>((resolve) => {
      const look = () => {
        if (moduleUpdates(store.get(modules.state)).some(moduleRunning)) return;
        off();
        resolve();
      };
      const off = store.sub(modules.state, look);
      look();
    });
  };
  const run: Readonly<Record<OverviewAction, () => unknown>> = {
    check: service.check,
    install: updateTheme,
    // 模块在主题重启时一并换上。主题要等新组件时先装组件，重启后接着更新主题；其余先换主题
    all: async () => {
      await updateModules();
      if (theme.phase !== 'available') return askComponent();
      await updateTheme();
      if (store.get(updater.status).phase === 'ready') await restart();
    },
    component: askComponent,
    modules: updateModules,
    rollback: () => {
      if (component.phase === 'available') return askComponent();
      return theme.phase === 'available' ? updateTheme() : updateModules();
    },
    restart,
    reset: updater.reset,
    recovery: async () => settle(await service.openRecovery(), 'update.pluginOpenFailed'),
    themePage: () => links.open(THEME_RELEASES_PAGE),
    pluginPage: () => links.open(PLUGIN_RELEASES_PAGE),
  };
  const act = async (action: OverviewAction) => {
    setActing(true);
    try {
      await run[action]();
    } finally {
      if (alive.current) setActing(false);
    }
  };
  const button = (action: OverviewAction, primary: boolean) => (
    <Button
      key={action}
      appearance={primary ? 'primary' : 'secondary'}
      className={primary ? undefined : controls.field}
      disabledFocusable={head.busy || acting}
      onClick={() => void act(action)}
    >
      {t(ACTION_TEXT[action])}
    </Button>
  );
  const line = failed ? t(failed) : head.line;
  return (
    <>
      <section
        className={compact ? `${styles.head} ${styles.compact}` : styles.head}
        aria-labelledby={titleId}
        data-settings-item={t('update.checkNow')}
      >
        <span className={styles.glyph} data-tone={head.tone} aria-hidden>
          {head.primary === 'restart' ? <ArrowClockwise24Regular /> : TONE_ICONS[head.tone]}
        </span>
        <div className={styles.status}>
          <div role="status">
            <h3 id={titleId}>{head.title}</h3>
          </div>
          {line && <p data-error={failed !== null || undefined}>{line}</p>}
        </div>
        <div className={styles.actions}>
          {head.others?.map((action) => button(action, false))}
          {head.primary && button(head.primary, true)}
        </div>
        {head.busy && head.tone === 'available' && (
          <ProgressBar
            className={styles.progress}
            aria-labelledby={titleId}
            value={head.progress && head.progress.done / head.progress.total}
          />
        )}
      </section>
      <ul className={styles.parts}>
        <Part
          icon={<Color20Regular aria-hidden />}
          name={t('update.themeName')}
          from={THEME_VERSION}
          part={themePart(input)}
        />
        {plugin && (
          <Part
            icon={<Box20Regular aria-hidden />}
            name={PLUGIN_COMPONENT}
            from={plugin}
            part={componentPart(input)}
          />
        )}
        {input.modules.map((module) => (
          <Part
            key={module.name}
            icon={<ModuleIcon module={module.name} />}
            name={t('update.moduleName', { name: t(MODULE_NAMES[module.name]) })}
            from={module.from}
            part={modulePart(input, module)}
          />
        ))}
      </ul>
      <ComponentDialog offer={offer} onClose={() => setOffer(null)} />
    </>
  );
}

/** 可更新的版本的更新内容，没有新版本时是当前版本的 */
function UpdateNews() {
  const input = useOverviewInput();
  const { t } = input;
  const locale = useAtomValueRawSync(localeAtom);
  const updater = useService(updaterKey);
  const view = useService(changelogViewKey);
  const log = useAtomValueRawSync(updater.changelog);
  const mode = useAtomValueRawSync(updater.mode);
  const controls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  const tools = useMemo(
    (): LogTools => ({ picture: view.picture, blocked: () => null, open: () => {} }),
    [view],
  );
  const version = themePart(input).to ?? THEME_VERSION;
  const entry = log?.entries.find((item) => item.version === version) ?? log?.entries[0];
  const page = entry && notesFor(entry, locale);
  if (!entry || !page?.notes) return null;
  const { title, summary, cover } = page.notes;
  const date =
    entry.date &&
    dateFormat(locale.active, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(entry.date));
  return (
    <>
      <SettingsSubheading>{t('update.logTitle')}</SettingsSubheading>
      <article
        className={compact ? `${styles.news} ${styles.compact}` : styles.news}
        data-settings-item={t('update.logTitle')}
      >
        <div className={styles.notes}>
          <div className={styles.release}>
            <Badge appearance="tint">{entry.version}</Badge>
            {entry.date && <time dateTime={entry.date}>{date}</time>}
          </div>
          <h4 lang={page.language ?? undefined}>{title}</h4>
          {summary && <p lang={page.language ?? undefined}>{summary}</p>}
          <div className={styles.open}>
            <Button className={controls.field} onClick={view.show}>
              {t('update.logView')}
            </Button>
            {mode === 'off' && <small>{t('update.logNetwork')}</small>}
          </div>
        </div>
        {/* 配图要联网取，检查过更新之后才显示 */}
        {cover && log?.source === 'remote' && (
          <div className={styles.cover}>
            <LogCover image={cover} tools={tools} />
          </div>
        )}
      </article>
    </>
  );
}

/** 更新方式与更新渠道，选中即保存；更新器没有运行时禁用。换渠道后检查一次 */
function UpdateOptions() {
  const t = useAtomValueRawSync(translateAtom);
  const updater = useService(updaterKey);
  const mode = useAtomValueRawSync(updater.mode);
  const channel = useAtomValueRawSync(updater.channel);
  const disabled = useAtomValueRawSync(updater.status).phase === 'off';
  const saved = (key: string) => (
    <SettingsSaveNotice persistence={updater.persistence} keys={[key]} />
  );
  return (
    <>
      <SettingsSubheading>{t('update.optionsTitle')}</SettingsSubheading>
      <SettingsCard
        icon={<CalendarClock20Regular />}
        title={t('update.modeTitle')}
        feedback={saved(UPDATE_MODE.key)}
        field
      >
        {(ids) => (
          <SettingsSelect
            {...ids}
            options={UPDATE_MODES.map((value) => ({
              value,
              label: t(UPDATE_MODE_TEXT[value].label),
              description: t(UPDATE_MODE_TEXT[value].description),
            }))}
            value={mode}
            disabled={disabled}
            onChange={(value) => void updater.setMode(value)}
          />
        )}
      </SettingsCard>
      <SettingsCard
        icon={<Branch20Regular />}
        title={t('update.channelTitle')}
        feedback={saved(UPDATE_CHANNEL.key)}
        field
      >
        {(ids) => (
          <SettingsSelect
            {...ids}
            options={UPDATE_CHANNELS.map((value) =>
              value === 'nightly'
                ? {
                    value,
                    label: t('update.channelNightly'),
                    description: t('update.channelNightlyHint'),
                  }
                : { value, label: t('update.channelStable') },
            )}
            value={channel}
            disabled={disabled}
            onChange={(value) => void updater.setChannel(value)}
          />
        )}
      </SettingsCard>
    </>
  );
}

/** 设置页的「更新」分区 */
export function UpdateSection() {
  return (
    <>
      <UpdateOverview />
      <UpdateNews />
      <UpdateOptions />
    </>
  );
}
