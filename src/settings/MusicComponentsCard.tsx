import {
  Button,
  Checkbox,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Spinner,
} from '@fluentui/react-components';
import { MusicNote220Regular, PuzzlePiece20Regular, Server20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { FadeImage } from '../kit/FadeImage.tsx';
import { useService } from '../kit/useService.ts';
import { Dialog, useDialogExit } from '../motion/Surfaces.tsx';
import { ModuleLicenses, type ModuleLicensesProps } from '../playback/ModuleLicenses.tsx';
import { MODULE_NAMES, MUSIC_MODULES, type MusicModule } from '../playback/musicComponents.ts';
import { musicStatusKey } from '../playback/musicStatus.ts';
import { musicUninstallKey, type UninstallStep } from '../playback/musicUninstall.ts';
import { onlineFavoritesKey } from '../playback/onlineFavorites.ts';
import { componentOf, type MusicComponentEntry } from '../server/ncmComponent.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { uninstallChoices } from './about.ts';
import bilibiliLogo from './module-logos/bilibili.webp';
import kugouLogo from './module-logos/kugou.webp';
import ncmLogo from './module-logos/ncm.webp';
import qqLogo from './module-logos/qq.webp';
import styles from './MusicComponentsCard.module.css';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { useLxSources } from './useLxSources.ts';
import { useMusicComponents } from './useMusicComponents.ts';

interface MusicComponentsCardProps {
  /** 本地服务还没就绪、读不到各包时，说明行写明在等它 */
  readonly waiting?: boolean;
}

const logo = (src: string) => (
  <FadeImage className={styles.logo} src={src} alt="" draggable={false} />
);

/**
 * 平台的 LOGO 随主题带，不用来源包给的地址：没装的模块读不到那份地址，向平台官网取图也会在用户选定之前
 * 就发出请求。Apple Music 与在线音源服务用各自卡上的图标
 */
const ICONS: Readonly<Record<MusicModule, ReactElement>> = {
  ncm: logo(ncmLogo),
  qq: logo(qqLogo),
  kugou: logo(kugouLogo),
  bilibili: logo(bilibiliLogo),
  apple: <MusicNote220Regular />,
  lxserver: <Server20Regular />,
};

/**
 * 「在线音乐模块」：后端登记的每个来源包一行，没装的下载、装了的卸载；设置的「关于」与新人引导共用
 * 没有来源时也在，卸载之后它是设置里唯一与在线音乐有关的地方。进页时重读一次在线音乐状态，读到之后才读各包
 */
export function MusicComponentsCard({ waiting = false }: MusicComponentsCardProps) {
  const t = useAtomValueRawSync(translateAtom);
  const status = useService(musicStatusKey);
  const state = useAtomValueRawSync(status.state);
  useEffect(() => status.refresh(), [status]);
  const ready = state.status === 'ready';
  const { components, install, refresh } = useMusicComponents(ready);
  const [uninstalling, setUninstalling] = useState<MusicModule | null>(null);
  const read =
    components === null
      ? []
      : MUSIC_MODULES.filter((id) => components.some((entry) => entry.name === id)).map((id) => ({
          id,
          component: componentOf(components, id),
        }));
  const installed = read.filter((row) => row.component.phase === 'installed').length;
  const updates = read.filter((row) => row.component.update?.phase === 'missing').length;
  // 还没装、可以下载的几个：来源与许可只对它们说明
  const offered = read.flatMap(({ id, component }) =>
    component.phase !== 'installed' && component.package
      ? [{ name: t(MODULE_NAMES[id]), licenses: component.package.licenses }]
      : [],
  );
  const termsId = useId();
  return (
    <>
      <SettingsExpander
        icon={<PuzzlePiece20Regular />}
        title={t('online.components')}
        description={
          !read.length
            ? waiting
              ? t('online.componentsWaiting')
              : undefined
            : updates
              ? t('online.componentsUpdatable', { count: installed, updates })
              : installed
                ? t('online.componentsInstalled', { count: installed })
                : t('online.componentsNone')
        }
      >
        {read.length > 0 && (
          <>
            {read.map((row) => (
              <ComponentRow
                key={row.id}
                icon={ICONS[row.id]}
                name={t(MODULE_NAMES[row.id])}
                component={row.component}
                termsId={termsId}
                install={() => install(row.id)}
                uninstall={() => setUninstalling(row.id)}
              />
            ))}
            {offered.length > 0 && <DownloadTerms id={termsId} modules={offered} />}
          </>
        )}
      </SettingsExpander>
      {uninstalling && (
        <UninstallDialog
          component={uninstalling}
          onSettled={refresh}
          onClose={() => setUninstalling(null)}
        />
      )}
    </>
  );
}

/** 各模块共用的来源与许可说明，写在列表末尾；每个模块含哪些许可点开才列出 */
function DownloadTerms({ id, modules }: ModuleLicensesProps & { readonly id: string }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <div className={styles.terms}>
      <span id={id}>{t('online.componentsTerms')}</span>
      <ModuleLicenses modules={modules} />
    </div>
  );
}

/** 一个模块一行：体积或已装的版本跟在名称后面，下载进度、失败原因与新版本才写到说明行 */
function ComponentRow({
  icon,
  name,
  component,
  termsId,
  install,
  uninstall,
}: {
  readonly icon: ReactElement;
  readonly name: string;
  readonly component: Omit<MusicComponentEntry, 'name'>;
  /** 来源与许可说明的 id，「下载」键用它作描述 */
  readonly termsId: string;
  readonly install: () => void;
  readonly uninstall: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const controls = useViewControlStyles();
  const buttonId = useId();
  const megabytes = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 1,
  });
  const { phase, package: offered, installed, update, revert } = component;
  // 有新版本时进度与失败说的是新版本
  const job = update ?? component;
  const version = update?.package?.version ?? '';
  const failed = job.failure !== null;
  const working = job.phase === 'downloading' || job.phase === 'installing';
  // 右端的「下载」键已说明没装，不另写「未安装」
  const meta =
    phase === 'installed'
      ? installed
        ? t('online.componentInstalled', { version: installed })
        : t('online.componentInstalledBare')
      : phase === 'missing' && offered
        ? megabytes.format(offered.size / 1e6)
        : undefined;
  const description =
    job.phase === 'downloading'
      ? t('online.componentDownloading', {
          received: megabytes.format(job.received / 1e6),
          size: megabytes.format((job.package?.size ?? 0) / 1e6),
        })
      : job.phase === 'installing'
        ? t('online.componentInstalling')
        : job.failure !== null
          ? t(
              update && job.failure === 'load'
                ? 'online.updateUnloadable'
                : `online.failure.${job.failure}`,
            )
          : update
            ? t(
                update.phase === 'installed'
                  ? 'update.ready'
                  : revert
                    ? 'online.componentRevertAvailable'
                    : 'update.available',
                { version },
              )
            : phase === 'missing' && !offered
              ? t('online.noPackage')
              : undefined;
  const fetching = job.package && (job.phase === 'missing' || failed);
  const actions = working
    ? []
    : [
        ...(fetching
          ? [
              {
                id: 'install',
                label: t(
                  failed
                    ? 'album.retry'
                    : revert
                      ? 'online.componentRevert'
                      : update
                        ? 'online.componentUpdate'
                        : 'online.download',
                ),
                run: install,
              },
            ]
          : []),
        // 加载不了的模块按没装列出，文件与登录状态仍在，也要能卸载
        ...(phase === 'installed' || component.failure === 'load'
          ? [{ id: 'uninstall', label: t('online.uninstall'), run: uninstall }]
          : []),
      ];
  return (
    <SettingsRow icon={icon} title={name} meta={meta} description={description} error={failed}>
      {({ labelId, descriptionId }) => (
        <div className={styles.actions}>
          {actions.map(({ id, label, run }) => (
            <Button
              key={id}
              className={controls.field}
              id={`${buttonId}-${id}`}
              aria-labelledby={`${buttonId}-${id} ${labelId}`}
              aria-describedby={
                [descriptionId, phase === 'missing' && termsId].filter(Boolean).join(' ') ||
                undefined
              }
              onClick={run}
            >
              {label}
            </Button>
          ))}
        </div>
      )}
    </SettingsRow>
  );
}

/**
 * 卸载一个来源包：两个勾选框只在有东西可删时出，缺省不勾。进行中两个键都不能按，也不能关；
 * 停在某一步时对话框留着，正文下写停在哪一步。不论成败，答回后都让卡重读各包的状态
 */
function UninstallDialog({
  component,
  onSettled,
  onClose,
}: {
  readonly component: MusicModule;
  readonly onSettled: () => void;
  readonly onClose: () => void;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(musicUninstallKey);
  const status = useService(musicStatusKey);
  const state = useAtomValueRawSync(status.state);
  const favorites = useService(onlineFavoritesKey);
  const counts = useAtomValueRawSync(favorites.platformCounts);
  const music = state.status === 'ready' ? state.music : null;
  const { sources } = useLxSources(component === 'lxserver' && music?.lxHosted === true);
  // 这个包此刻提供的平台上的收藏；别的包压过的平台不算
  const favorited = (music?.sources ?? [])
    .filter((source) => source.module === component)
    .reduce((sum, source) => sum + (counts.get(source.platform) ?? 0), 0);
  const offered = uninstallChoices(component, favorited, sources?.length ?? 0);
  const [deleteFavorites, setDeleteFavorites] = useState(false);
  const [deleteSources, setDeleteSources] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState<UninstallStep | 'unknown' | null>(null);
  const exit = useDialogExit(onClose);
  const name = t(MODULE_NAMES[component]);
  const run = () => {
    setRunning(true);
    setStopped(null);
    service
      .uninstall(component, {
        favorites: offered.favorites && deleteFavorites,
        sources: offered.sources && deleteSources,
      })
      .then(
        (step) => {
          onSettled();
          if (step === null) exit.close();
          else setStopped(step);
        },
        () => setStopped('unknown'),
      )
      .finally(() => setRunning(false));
  };
  // 停在重启后端时组件已经卸掉，再按「卸载」没有可做的事，只留「关闭」
  const done = stopped === 'restart';
  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      modalType="alert"
      onOpenChange={(_, data) => {
        if (!data.open && !running) exit.close();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('online.uninstallTitle', { name })}</DialogTitle>
          <DialogContent className={styles.content}>
            <p>{t(`online.uninstallMessage.${component}`)}</p>
            {(offered.favorites || offered.sources) && (
              <div className={styles.options}>
                {offered.favorites && (
                  <Checkbox
                    label={t('online.uninstallFavorites')}
                    checked={deleteFavorites}
                    disabled={running || done}
                    onChange={(_, data) => setDeleteFavorites(data.checked === true)}
                  />
                )}
                {offered.sources && (
                  <Checkbox
                    label={t('online.uninstallSources')}
                    checked={deleteSources}
                    disabled={running || done}
                    onChange={(_, data) => setDeleteSources(data.checked === true)}
                  />
                )}
              </div>
            )}
            <span className={styles.failure} role="alert">
              {stopped &&
                t(
                  stopped === 'unknown'
                    ? 'online.uninstallError'
                    : `online.uninstallFailed.${stopped}`,
                )}
            </span>
          </DialogContent>
          <DialogActions>
            {done ? (
              <Button appearance="primary" onClick={exit.close}>
                {t('online.uninstallClose')}
              </Button>
            ) : (
              <>
                <Button appearance="primary" disabledFocusable={running} onClick={run}>
                  {running ? (
                    <Spinner size="tiny" aria-label={t('online.uninstalling')} />
                  ) : (
                    t('online.uninstall')
                  )}
                </Button>
                <Button
                  className={controls.field}
                  data-dialog-focus
                  disabledFocusable={running}
                  onClick={exit.close}
                >
                  {t('common.cancel')}
                </Button>
              </>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
