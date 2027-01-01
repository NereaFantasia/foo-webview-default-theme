import {
  Badge,
  Button,
  DialogTitle,
  Option,
  Tab,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { ArrowClockwise16Regular, ArrowDownload16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { dateFormat } from '../i18n/formats.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { useExternalLinks } from '../kit/external-link/ExternalLinkProvider.tsx';
import { useService } from '../kit/useService.ts';
import { ProgressBar } from '../kit/ProgressBar.tsx';
import { ScrollDropdown } from '../kit/ScrollDropdown.tsx';
import { Dialog, TabList } from '../motion/Surfaces.tsx';
import { BACK_BUTTON, BACK_KEYS, FORWARD_BUTTON, FORWARD_KEYS } from '../nav/navCommands.ts';
import { escapeOnOtherSurface } from '../nav/surfaceFocus.ts';
import { useCommand } from '../nav/useCommand.ts';
import { changelogVersionState, notesFor, type ChangelogVersionState } from './changelog.ts';
import { ChangelogBody, LogCover, type LogTools } from './ChangelogBody.tsx';
import { changelogViewKey } from './changelogView.ts';
import { compareVersions } from './contract.ts';
import { themeProgressText } from './progressText.ts';
import { updaterKey } from './updater.ts';
import styles from './ChangelogDialog.module.css';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';

/** 旧版本看日期就知道，不另写状态 */
const STATE_TEXT: Record<Exclude<ChangelogVersionState, 'old'>, MessageKey> = {
  current: 'update.logCurrent',
  pending: 'update.logPending',
  revoked: 'update.logRevoked',
  available: 'update.logAvailable',
  included: 'update.logIncluded',
  plugin: 'update.logPlugin',
  manual: 'update.logManual',
  unavailable: 'update.logUnavailable',
};
const REASON_TEXT: Partial<Record<ChangelogVersionState, MessageKey>> = {
  revoked: 'update.logRevokedHint',
  included: 'update.logIncludedHint',
  plugin: 'update.logPluginHint',
  manual: 'update.logManualHint',
  unavailable: 'update.logUnavailableHint',
};
/** 版本列表里除日期外还要写出来的状态。列表窄，与日期同在一行，只写短语 */
const LISTED_STATES = [
  ['current', 'update.logCurrent'],
  ['pending', 'update.logPendingShort'],
  ['available', 'update.logAvailable'],
  ['revoked', 'update.logRevoked'],
] as const satisfies readonly (readonly [ChangelogVersionState, MessageKey])[];
const useStyles = makeStyles({
  surface: {
    width: `min(980px, calc(100vw - ${tokens.spacingHorizontalL} * 2))`,
    height: '700px',
    maxWidth: `calc(100vw - ${tokens.spacingHorizontalL} * 2)`,
    maxHeight: `calc(100dvh - ${tokens.spacingVerticalXXL} * 2)`,
    boxSizing: 'border-box',
    padding: 0,
    overflow: 'hidden',
  },
  title: {
    display: 'block',
    fontSize: tokens.fontSizeHero700,
    lineHeight: tokens.lineHeightHero700,
    overflowWrap: 'anywhere',
  },
  tabs: { minHeight: 0, flexWrap: 'nowrap', overflowY: 'auto' },
  tab: { flexShrink: 0, justifyContent: 'flex-start' },
  picker: { width: '100%', minWidth: 0 },
  badge: { flexShrink: 0, maxWidth: '100%', whiteSpace: 'normal', height: 'auto' },
});

/** 正文里 `theme:` 开头的目标 */
export interface ThemeLinks {
  readonly available: (to: string) => boolean;
  readonly open: (to: string) => void;
}

export function ChangelogDialog({ links }: { readonly links: ThemeLinks }) {
  const viewControls = useViewControlStyles();
  const view = useService(changelogViewKey);
  const updater = useService(updaterKey);
  const open = useAtomValueRawSync(view.opened);
  const version = useAtomValueRawSync(view.selected);
  const log = useAtomValueRawSync(updater.changelog);
  const catalog = useAtomValueRawSync(updater.catalog);
  const status = useAtomValueRawSync(updater.status);
  const fetching = useAtomValueRawSync(updater.changelogLoading);
  const failed = useAtomValueRawSync(updater.changelogFailed);
  const locale = useAtomValueRawSync(localeAtom);
  const t = useAtomValueRawSync(translateAtom);
  const web = useExternalLinks();
  const classes = useStyles();
  const content = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const alive = useRef(false);
  const [restartFailed, setRestartFailed] = useState(false);
  const titleId = useId();
  const panelId = useId();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0;
    tabs.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setRestartFailed(false);
  }, [version, open]);
  useCommand({
    id: 'update.changelog.close',
    layer: 'overlay',
    keys: [{ key: 'Escape' }, ...BACK_KEYS],
    buttons: [BACK_BUTTON],
    enabled: (input) => open && !escapeOnOtherSurface(input, null),
    run: view.close,
  });
  useCommand({
    id: 'update.changelog.forward',
    layer: 'overlay',
    keys: FORWARD_KEYS,
    buttons: [FORWARD_BUTTON],
    enabled: () => open,
    run: () => {},
  });
  const entry = log?.entries.find((item) => item.version === version);
  const page = entry ? notesFor(entry, locale) : null;
  const state = entry && catalog ? changelogVersionState(entry.version, catalog) : null;
  const reason = state ? REASON_TEXT[state] : undefined;
  const loading = fetching || status.phase === 'checking';
  const installable = !!catalog && status.phase === 'available' && status.version === version;
  const restartable = !!catalog && status.phase === 'ready' && status.version === version;
  const progress = themeProgressText(t, locale.active, status);
  const unavailable = failed || (status.phase === 'idle' && !!status.failure);
  const restart = async () => {
    const ok = await updater.restart();
    if (alive.current) setRestartFailed(!ok);
  };
  const newer =
    !!version && !!catalog && (compareVersions(version, catalog.context.current) ?? 0) > 0;
  const tools = useMemo(
    (): LogTools => ({
      picture: view.picture,
      blocked: (to) => {
        if (!to.startsWith('theme:') || links.available(to)) return null;
        return newer ? t('update.logTargetNewer', { version }) : t('update.logTargetMissing');
      },
      open: (to) => {
        if (!to.startsWith('theme:')) {
          web.open(to);
          return;
        }
        view.close();
        links.open(to);
      },
    }),
    [view, links, web, newer, version, t],
  );
  const dayText = (date: string) =>
    dateFormat(locale.active, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date));
  const notes = page?.notes;
  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => {
        if (!data.open) view.close();
      }}
    >
      <DialogSurface
        className={classes.surface}
        aria-labelledby={titleId}
        aria-describedby={undefined}
      >
        <div className={styles.layout}>
          <div className={styles.versions}>
            <div className={styles.caption}>{t('update.logTitle')}</div>
            <TabList
              ref={tabs}
              vertical
              className={classes.tabs}
              selectedValue={version}
              aria-label={t('update.logVersions')}
              onTabSelect={(_, data) => {
                if (typeof data.value === 'string') view.select(data.value);
              }}
            >
              {log?.entries.map((item) => {
                const known = catalog ? changelogVersionState(item.version, catalog) : null;
                const listed = LISTED_STATES.find(([state]) => state === known);
                return (
                  <Tab
                    key={item.version}
                    value={item.version}
                    className={classes.tab}
                    aria-controls={panelId}
                  >
                    <span className={styles.version} data-state={listed?.[0]}>
                      {item.version}
                      <small>
                        {item.date && <span>{dayText(item.date)}</span>}
                        {listed && <span>{t(listed[1])}</span>}
                      </small>
                    </span>
                  </Tab>
                );
              })}
            </TabList>
          </div>
          <div className={styles.main}>
            <div className={styles.progress}>
              {loading && <ProgressBar aria-label={t('update.logLoading')} />}
            </div>
            <div
              ref={content}
              className={styles.content}
              role="tabpanel"
              id={panelId}
              aria-label={version ?? t('update.logTitle')}
              tabIndex={0}
              lang={page?.language ?? undefined}
            >
              {notes?.cover && <LogCover image={notes.cover} tools={tools} />}
              <div className={styles.page}>
                <header className={styles.header}>
                  <div className={styles.picker}>
                    <ScrollDropdown
                      className={mergeClasses(viewControls.field, classes.picker)}
                      aria-label={t('update.logVersions')}
                      value={version ?? ''}
                      selectedOptions={version ? [version] : []}
                      onOptionSelect={(_, data) => {
                        if (data.optionValue) view.select(data.optionValue);
                      }}
                    >
                      {log?.entries.map((item) => (
                        <Option key={item.version} value={item.version}>
                          {item.version}
                        </Option>
                      ))}
                    </ScrollDropdown>
                  </div>
                  <div className={styles.meta}>
                    {version && (
                      <Badge appearance="tint" className={classes.badge}>
                        {version}
                      </Badge>
                    )}
                    {entry?.date && <time dateTime={entry.date}>{dayText(entry.date)}</time>}
                    {state && state !== 'old' && <span>{t(STATE_TEXT[state])}</span>}
                    {page?.language && page.language !== locale.active && (
                      <span>{t('update.logLanguage', { language: page.language })}</span>
                    )}
                  </div>
                  <DialogTitle id={titleId} className={classes.title}>
                    {notes?.title ?? t('update.logTitle')}
                  </DialogTitle>
                  {notes?.summary && <p className={styles.summary}>{notes.summary}</p>}
                  {reason && <p className={styles.reason}>{t(reason)}</p>}
                </header>
                {notes ? (
                  <ChangelogBody notes={notes} fixesTitle={t('update.logFixes')} tools={tools} />
                ) : (
                  <p className={styles.empty}>
                    {t(loading ? 'update.logLoading' : 'update.logEmpty')}
                  </p>
                )}
              </div>
            </div>
            <footer className={styles.footer}>
              <div className={styles.bottom}>
                {/* 下载量一直在变，读屏不逐次播报 */}
                <span
                  className={styles.notice}
                  role="status"
                  aria-live={progress === null ? 'polite' : 'off'}
                >
                  {progress ?? (unavailable ? t('update.logRemoteFailed') : null)}
                </span>
                <div className={styles.actions}>
                  {installable && (
                    <Button
                      appearance="primary"
                      icon={<ArrowDownload16Regular />}
                      onClick={() => void updater.install()}
                    >
                      {t('update.installNow')}
                    </Button>
                  )}
                  {restartable && (
                    <Button
                      appearance="primary"
                      icon={<ArrowClockwise16Regular />}
                      onClick={() => void restart()}
                    >
                      {t('update.restartNow')}
                    </Button>
                  )}
                  <Button className={viewControls.field} onClick={view.close}>
                    {t('update.logClose')}
                  </Button>
                </div>
              </div>
              {restartFailed && (
                <span role="alert" className={styles.error}>
                  {t('update.restartFailed')}
                </span>
              )}
            </footer>
          </div>
        </div>
      </DialogSurface>
    </Dialog>
  );
}
