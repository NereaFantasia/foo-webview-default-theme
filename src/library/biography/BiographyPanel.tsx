import { Menu } from '../../motion/Surfaces.tsx';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import {
  Button,
  Link,
  MenuItem,
  MenuList,
  MenuTrigger,
  Spinner,
  Switch,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowClockwise16Regular,
  ArrowClockwise20Regular,
  MoreHorizontal20Regular,
  PersonEdit16Regular,
  PersonEdit20Regular,
  Settings16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { Ref } from 'react';
import { useExternalLinks } from '../../kit/external-link/ExternalLinkProvider.tsx';
import type { Translate } from '../../i18n/translate.ts';
import type { BiographyPrefsService } from './biographyPrefs.ts';
import { BiographyArticle, type AboutRow } from './article/BiographyArticle.tsx';
import { IdentitySection } from './identity/IdentitySection.tsx';
import styles from './BiographyPanel.module.css';
import { useBiographyView, type BiographyViewProps } from './useBiographyView.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';

export interface BiographyPanelProps extends BiographyViewProps {
  /** 标题，缺省是艺人名 */
  readonly heading?: string;
  /** 艺人头像，写在全文上面 */
  readonly avatar?: string | undefined;
  /** 资料表里另加的几行 */
  readonly rows?: readonly AboutRow[];
  readonly artistImages?: ReadonlyMap<string, string>;
  readonly artistLinks?: ReadonlyMap<string, () => void>;
  readonly t: Translate;
}

export function BiographyOnlineSetting({
  prefs,
  t,
  labelId,
  inputRef,
}: {
  readonly prefs: BiographyPrefsService;
  readonly t: Translate;
  readonly labelId?: string;
  readonly inputRef?: Ref<HTMLInputElement>;
}) {
  const controls = useViewControlStyles();
  const state = useAtomValueRawSync(prefs.state);
  return (
    <div className={styles.setting}>
      <Switch
        input={{ ref: inputRef }}
        label={labelId ? undefined : t('biography.online')}
        aria-labelledby={labelId}
        checked={state.enabled}
        disabled={!state.loaded || state.busy}
        onChange={(_, data) => prefs.setEnabled(data.checked)}
      />
      <span role="status">{state.failed && t('biography.prefsFailed')}</span>
      {state.failed && (
        <Button className={controls.field} onClick={() => void prefs.retry()}>
          {t('biography.retry')}
        </Button>
      )}
    </div>
  );
}

/** 艺人页「关于」里的简介：正文、资料与来源，没认定身份时换成候选与搜索 */
export function BiographyPanel(props: BiographyPanelProps) {
  const controls = useViewControlStyles();
  const { artist, t } = props;
  const links = useExternalLinks();
  const view = useBiographyView(props);
  const { state, cache, settings, apple, unconfirmed, loading } = view;
  const status = state.problem
    ? t(`biography.${state.problem}`)
    : state.status === 'disabled' || state.status === 'missing' || state.status === 'cleared'
      ? t(`biography.${state.status}`)
      : '';
  return (
    <section
      className={styles.root}
      aria-label={t('biography.title')}
      data-biography
      data-biography-state={state.status}
    >
      <div className={styles.heading}>
        {artist && <h2 className={styles.artist}>{props.heading ?? props.name ?? artist}</h2>}
        {artist && (settings.enabled || props.onOpenSettings) && (
          <div className={styles.tools}>
            {settings.enabled && !unconfirmed && (
              <>
                <Tooltip content={t('biography.refresh')} relationship="label">
                  <Button
                    className={controls.icon}
                    appearance="subtle"
                    icon={<ArrowClockwise20Regular />}
                    aria-label={t('biography.refresh')}
                    disabled={cache.clearing || loading}
                    onClick={() => view.refresh()}
                  />
                </Tooltip>
                {!apple && (
                  <Tooltip content={t('biography.changeIdentity')} relationship="label">
                    <Button
                      className={controls.icon}
                      appearance="subtle"
                      icon={<PersonEdit20Regular />}
                      aria-label={t('biography.changeIdentity')}
                      disabled={settings.busy}
                      onClick={view.reidentify}
                    />
                  </Tooltip>
                )}
              </>
            )}
            {(props.onOpenSettings || view.rematch || view.rejectDocument) && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <Tooltip content={t('biography.more')} relationship="label">
                    <Button
                      className={controls.icon}
                      appearance="subtle"
                      icon={<MoreHorizontal20Regular />}
                      aria-label={t('biography.more')}
                    />
                  </Tooltip>
                </MenuTrigger>
                <MenuSurface>
                  <MenuList>
                    {view.rematch && (
                      <MenuItem
                        icon={<ArrowClockwise16Regular />}
                        disabled={
                          view.resolving || !settings.loaded || settings.busy || cache.clearing
                        }
                        onClick={view.rematch}
                      >
                        {t('biography.rematch')}
                      </MenuItem>
                    )}
                    {view.rejectDocument && (
                      <MenuItem
                        icon={<PersonEdit16Regular />}
                        disabled={settings.busy}
                        onClick={view.rejectDocument}
                      >
                        {t('biography.appleNotThis')}
                      </MenuItem>
                    )}
                    {props.onOpenSettings && (
                      <MenuItem icon={<Settings16Regular />} onClick={props.onOpenSettings}>
                        {t('biography.openSettings')}
                      </MenuItem>
                    )}
                  </MenuList>
                </MenuSurface>
              </Menu>
            )}
          </div>
        )}
      </div>
      <BiographyArticle
        lead={
          <>
            <div className={styles.status} role="status">
              {loading && <Spinner size="tiny" aria-label={t('biography.loading')} />}
              {status && <span>{status}</span>}
              {state.fallbackProblem && (
                <span>
                  {t('common.labeled', {
                    label: t('biography.lastfmFallbackFailed'),
                    text: t(`biography.${state.fallbackProblem}`),
                  })}
                </span>
              )}
              {state.problemDetail && (
                <span className={styles.statusDetail}>{state.problemDetail}</span>
              )}
              {state.stale && <span>{t('biography.stale')}</span>}
              {state.cacheFailed && <span>{t('biography.cacheFailed')}</span>}
              {settings.failed && <span>{t('biography.prefsFailed')}</span>}
              {state.detailsProblem && (
                <span>
                  {t('common.labeled', {
                    label: t('biography.detailsFailed'),
                    text: t(`biography.${state.detailsProblem}`),
                  })}
                </span>
              )}
              {state.detailsProblemDetail && (
                <span className={styles.statusDetail}>{state.detailsProblemDetail}</span>
              )}
              {(state.problem ||
                state.detailsProblem ||
                state.fallbackProblem ||
                state.status === 'cleared') && (
                <Button
                  className={controls.icon}
                  size="small"
                  appearance="subtle"
                  icon={<ArrowClockwise20Regular />}
                  disabled={loading || cache.clearing}
                  onClick={view.retry}
                >
                  {t('biography.retry')}
                </Button>
              )}
              {apple && state.status === 'missing' && (
                <Button
                  className={controls.icon}
                  size="small"
                  appearance="subtle"
                  onClick={view.reidentify}
                >
                  {t('biography.appleNotThis')}
                </Button>
              )}
            </div>
            {props.onOpenSettings && state.status === 'disabled' && (
              <div className={styles.settingsLink}>
                <Link onClick={props.onOpenSettings}>{t('biography.openSettings')}</Link>
              </div>
            )}
            <IdentitySection {...props} view={view} />
          </>
        }
        name={props.name ?? artist ?? ''}
        avatar={props.avatar}
        rows={props.rows}
        document={state.document}
        details={state.details}
        facts={view.facts}
        factsUrl={view.factsUrl}
        artistImages={props.artistImages}
        artistLinks={props.artistLinks}
        t={t}
        onOpen={links.open}
      />
    </section>
  );
}
