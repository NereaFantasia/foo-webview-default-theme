import {
  Body1,
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Spinner,
  Switch,
} from '@fluentui/react-components';
import {
  CloudCheckmark20Regular,
  HeadphonesSoundWave20Regular,
  SoundWaveCircle20Regular,
  Search20Regular,
  ShieldError16Regular,
  Wand20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { ModuleLicenses } from '../playback/ModuleLicenses.tsx';
import { MusicClientError, musicClientKey } from '../playback/musicClient.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import { musicStatusKey } from '../playback/musicStatus.ts';
import { APPLE_MIX, ONLINE_QUALITY, onlineQualityKey } from '../playback/onlineQuality.ts';
import { PREFERRED_PLATFORM } from '../playback/preferredPlatform.ts';
import type { AudioMix, SpatialMix } from '../server/musicMix.ts';
import { supplyingPlatforms } from '../playback/elsewhere.ts';
import { SEARCH_ONLINE, searchOnlinePrefKey } from '../playback/searchOnlinePref.ts';
import {
  statusSource,
  type MusicLoginCode,
  type MusicLoginState,
} from '../server/musicProtocol.ts';
import { componentOf } from '../server/ncmComponent.ts';
import { MUSIC_QUALITIES, type MusicPlatform, type MusicQuality } from '../server/musicObjects.ts';
import {
  AccountBadges,
  AccountIcon,
  AccountProfilePanel,
  useAccountProfile,
} from './AccountProfile.tsx';
import { AppleMusicCard } from './AppleMusicCard.tsx';
import { DownloadCard } from './DownloadCard.tsx';
import { ElsewhereCard } from './ElsewhereCard.tsx';
import { MusicComponentsCard } from './MusicComponentsCard.tsx';
import { NetworkProxyCard } from './NetworkProxyCard.tsx';
import { OtherPlatformsCard } from './OtherPlatformsCard.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { FavoritePlaceRow } from './FavoritePlaceRow.tsx';
import { PlayReportRow } from './PlayReportRow.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsSaveNotice } from './SettingsSaveNotice.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { SettingsSegmented } from './SettingsSegmented.tsx';
import { useMusicComponents } from './useMusicComponents.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import styles from './OnlineMusicSection.module.css';

const QUALITY_LABELS: Readonly<Record<MusicQuality, MessageKey>> = {
  '128k': 'online.qualityOption.128k',
  '320k': 'online.qualityOption.320k',
  flac: 'online.qualityOption.flac',
  flac24bit: 'online.qualityOption.flac24bit',
};

/** 扫码后隔多久问一次登录状态，毫秒 */
const LOGIN_POLL_MS = 2000;

/** 账号卡里随平台变化的文案 */
interface AccountCopy {
  readonly title: MessageKey;
  /** 没登录时的说明 */
  readonly detail: MessageKey;
  /** 扫码说明，写明用哪个 App 扫 */
  readonly hint: MessageKey;
  readonly risk: MessageKey;
  readonly signOutTitle: MessageKey;
  readonly signOutMessage: MessageKey;
}

const NETEASE_ACCOUNT: AccountCopy = {
  title: 'online.account',
  detail: 'online.accountDetail',
  hint: 'online.qrHint',
  risk: 'online.qrRisk',
  signOutTitle: 'online.signOutTitle',
  signOutMessage: 'online.signOutMessage',
};

/** 来源包平台的账号卡文案；平台声明能登录、这里也登记了文案时才出卡 */
const PACKAGE_ACCOUNTS = new Map<MusicPlatform, AccountCopy>([
  [
    'tx',
    {
      title: 'online.qq.account',
      detail: 'online.accountDetail',
      hint: 'online.qq.qrHint',
      risk: 'online.qq.qrRisk',
      signOutTitle: 'online.qq.signOutTitle',
      signOutMessage: 'online.qq.signOutMessage',
    },
  ],
  [
    'kg',
    {
      title: 'online.kugou.account',
      detail: 'online.kugou.accountDetail',
      hint: 'online.kugou.qrHint',
      risk: 'online.kugou.qrRisk',
      signOutTitle: 'online.kugou.signOutTitle',
      signOutMessage: 'online.kugou.signOutMessage',
    },
  ],
  [
    'bl',
    {
      title: 'online.bilibili.account',
      detail: 'online.bilibili.accountDetail',
      hint: 'online.bilibili.qrHint',
      risk: 'online.bilibili.qrRisk',
      signOutTitle: 'online.bilibili.signOutTitle',
      signOutMessage: 'online.bilibili.signOutMessage',
    },
  ],
]);

/**
 * 「在线音乐」一组：网易云与来源包平台的账号、首选平台、默认音质、搜索时包含在线音乐、其他平台的内容、解灰，
 * 经 lxserver 的其他平台，以及各模块的下载与卸载。
 * 网易云账号卡常驻，组件没下载时在卡上下载
 */
export function OnlineMusicSection() {
  const status = useService(musicStatusKey);
  const state = useAtomValueRawSync(status.state);
  useEffect(() => status.refresh(), [status]);
  const mixes =
    state.status === 'ready' ? statusSource(state.music, 'am')?.capabilities.mixes : undefined;
  const packaged =
    state.status === 'ready'
      ? state.music.sources.flatMap(({ platform, capabilities }) => {
          const copy = PACKAGE_ACCOUNTS.get(platform);
          return copy && capabilities.login ? [{ platform, copy }] : [];
        })
      : [];
  const usable =
    state.status === 'ready'
      ? state.music.sources.flatMap(({ platform, unavailable }) =>
          !unavailable && state.music.platforms.includes(platform) ? [platform] : [],
        )
      : [];
  const supplying = state.status === 'ready' ? supplyingPlatforms(state.music.sources) : [];
  return (
    <>
      <AccountCard platform="wy" copy={NETEASE_ACCOUNT} />
      {packaged.map(({ platform, copy }) => (
        <AccountCard key={platform} platform={platform} copy={copy} />
      ))}
      <AppleMusicCard />
      {usable.length > 1 && <PreferredPlatformCard platforms={usable} />}
      <QualityCard />
      <DownloadCard />
      {mixes?.length ? <AppleMixCard mixes={mixes} /> : null}
      <SearchOnlineCard />
      {supplying.length > 1 && <ElsewhereCard platforms={supplying} />}
      <UnblockCard />
      <NetworkProxyCard />
      <OtherPlatformsCard />
      <MusicComponentsCard />
    </>
  );
}

function AccountCard({
  platform,
  copy,
}: {
  readonly platform: MusicPlatform;
  readonly copy: AccountCopy;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const client = useService(musicClientKey);
  const status = useService(musicStatusKey);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const state = useAtomValueRawSync(status.state);
  const [signingIn, setSigningIn] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const unavailable = state.status === 'failed';
  const music = state.status === 'ready' ? state.music : null;
  const source = music && statusSource(music, platform);
  const account = source?.account ?? null;
  const brand = source?.brand;
  const profile = useAccountProfile(platform, account !== null);
  const loaded = profile.state.status === 'ready' ? profile.state.profile : null;
  // 网易云组件没下载时取不了二维码；加载失败（failed）的下一次请求会重新加载，照常能登录
  const missing = platform === 'wy' && music?.ncm === 'missing';
  const canSignIn = music !== null && account === null && !missing;
  const { components, install } = useMusicComponents(missing);
  const component = components && componentOf(components, 'ncm');
  const megabytes = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 1,
  });
  const offered = component?.package ?? null;
  const working = component?.phase === 'downloading' || component?.phase === 'installing';
  const installFailed = component?.phase === 'missing' && !!component.failure;
  // 组件没下载时就地下载，与「其他平台」卡同一个写法：说明行写体积与来源，许可点开才列，卡头是「下载」键
  const setup =
    component?.phase === 'downloading'
      ? t('online.downloadProgress', {
          received: megabytes.format(component.received / 1e6),
          size: megabytes.format((offered?.size ?? 0) / 1e6),
        })
      : component?.phase === 'installing'
        ? t('online.installing')
        : installFailed && component.failure
          ? t(`online.failure.${component.failure}`)
          : offered
            ? t('online.setupBrief', { size: megabytes.format(offered.size / 1e6) })
            : component
              ? t('online.noPackage')
              : t('online.setupTitle');
  // 登录成功后回到起点：以后退出登录或登录失效，不该自己又去取二维码
  if (account && signingIn) setSigningIn(false);
  const login = useQrLogin(platform, signingIn && canSignIn);
  const signOut = () => {
    setConfirming(false);
    setLeaving(true);
    setFailed(false);
    void client
      .logout(platform)
      .then(
        (next) => status.apply(next),
        () => setFailed(true),
      )
      .finally(() => setLeaving(false));
  };
  return (
    <>
      {/* 登录后标题换成昵称，按平台认卡 */}
      <div className={styles.account} data-account={platform}>
        <SettingsExpander
          largeIcon={brand !== undefined || account !== null}
          icon={
            <AccountIcon
              brand={brand}
              signedIn={account !== null}
              avatar={loaded?.avatar ?? null}
              name={loaded?.nickname ?? account?.nickname ?? ''}
            />
          }
          // 登录后标题是昵称，说明行是各家的徽章与等级；平台由图标位的小 LOGO 认出
          title={(account && (loaded?.nickname ?? account.nickname)) || t(copy.title)}
          name={t(copy.title)}
          description={
            failed ? (
              t('online.signOutFailed')
            ) : unavailable ? (
              t('online.unavailableDetail')
            ) : account ? (
              loaded ? (
                <AccountBadges profile={loaded} />
              ) : profile.state.status === 'loading' ? undefined : (
                t(account.vip ? 'online.signedInMember' : 'online.signedIn')
              )
            ) : missing ? (
              setup
            ) : (
              t(copy.detail)
            )
          }
          error={failed || unavailable || (missing && installFailed)}
          feedback={
            missing && !working && offered ? (
              <ModuleLicenses
                modules={[{ name: t('online.componentNcm'), licenses: offered.licenses }]}
              />
            ) : undefined
          }
          control={
            account
              ? () => (
                  <Button
                    className={viewControls.field}
                    disabledFocusable={leaving}
                    icon={leaving ? <Spinner size="tiny" /> : undefined}
                    onClick={() => setConfirming(true)}
                  >
                    {t('online.signOut')}
                  </Button>
                )
              : unavailable
                ? () => (
                    <Button className={viewControls.field} onClick={() => void status.reconnect()}>
                      {t('album.retry')}
                    </Button>
                  )
                : missing
                  ? working || (component && !offered)
                    ? undefined
                    : () => (
                        <Button className={viewControls.field} onClick={() => install('ncm')}>
                          {t(installFailed ? 'album.retry' : 'online.download')}
                        </Button>
                      )
                  : canSignIn && !signingIn
                    ? () => (
                        <Button className={viewControls.field} onClick={() => setSigningIn(true)}>
                          {t('online.signIn')}
                        </Button>
                      )
                    : undefined
          }
          // 点了「登录」才有展开区，从收起的样子滑出来
        >
          {account ? (
            <>
              {profile.state.status !== 'unsupported' && (
                <AccountProfilePanel
                  platform={platform}
                  brand={brand}
                  state={profile.state}
                  locale={profile.locale}
                  onRetry={profile.retry}
                  onReplace={profile.replace}
                />
              )}
              {source?.capabilities.favoriteWrites?.length ? (
                <FavoritePlaceRow platform={platform} />
              ) : null}
              {source?.capabilities.playReports ? <PlayReportRow platform={platform} /> : null}
            </>
          ) : (
            signingIn && canSignIn && <LoginPanel login={login} copy={copy} />
          )}
        </SettingsExpander>
      </div>
      <Dialog
        open={confirming}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open) setConfirming(false);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t(copy.signOutTitle)}</DialogTitle>
            <DialogContent>{t(copy.signOutMessage)}</DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={signOut}>
                {t('online.signOut')}
              </Button>
              <Button
                className={viewControls.field}
                data-dialog-focus
                onClick={() => setConfirming(false)}
              >
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}

type LoginPhase = MusicLoginState | 'loading' | 'failed' | 'not-saved';

interface QrLogin {
  readonly code: MusicLoginCode | null;
  readonly phase: LoginPhase;
  refresh(): void;
}

/**
 * 扫码登录：`active` 为真时取一张二维码，隔一会儿问一次扫码状态；登录成功后重读服务状态，
 * 二维码过期或登录信息存不进本机时停下等刷新
 * 挂在账号卡上、不在展开区里：收起会卸掉展开区，登录照常进行，收着扫完码也能登上。`active` 变假或离开设置页时停下
 */
function useQrLogin(platform: MusicPlatform, active: boolean): QrLogin {
  const client = useService(musicClientKey);
  const status = useService(musicStatusKey);
  const [round, setRound] = useState(0);
  const [code, setCode] = useState<MusicLoginCode | null>(null);
  const [phase, setPhase] = useState<LoginPhase>('loading');
  useEffect(() => {
    if (!active) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setPhase('loading');
    setCode(null);
    const check = (key: string) => {
      timer = setTimeout(() => {
        client.loginCheck(platform, key, { signal }).then(
          (next) => {
            if (signal.aborted) return;
            setPhase(next);
            if (next === 'signed-in') status.refresh();
            else if (next !== 'expired') check(key);
          },
          (error: unknown) => {
            if (signal.aborted) return;
            if (error instanceof MusicClientError && error.code === 'settings-unavailable')
              setPhase('not-saved');
            else check(key);
          },
        );
      }, LOGIN_POLL_MS);
    };
    client.loginStart(platform, { signal }).then(
      (next) => {
        if (signal.aborted) return;
        setCode(next);
        setPhase('waiting');
        check(next.key);
      },
      () => {
        if (!signal.aborted) setPhase('failed');
      },
    );
    return () => {
      lifetime.abort();
      clearTimeout(timer);
      // 下次再登录时不先露出这一轮的旧二维码
      setCode(null);
      setPhase('loading');
    };
  }, [platform, active, client, status, round]);
  return { code, phase, refresh: () => setRound((value) => value + 1) };
}

/** 展开区：左边二维码，右边扫码说明、风险与刷新；登录的状态由账号卡上的 `useQrLogin` 管 */
function LoginPanel({ login, copy }: { readonly login: QrLogin; readonly copy: AccountCopy }) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const { code, phase } = login;
  const note =
    phase === 'scanned'
      ? t('online.qrScanned')
      : phase === 'expired'
        ? t('online.qrExpired')
        : phase === 'failed'
          ? t('online.qrFailed')
          : phase === 'not-saved'
            ? t('online.signInNotSaved')
            : null;
  return (
    <div className={styles.login}>
      <span
        className={styles.code}
        data-expired={phase === 'expired' || phase === 'not-saved' || undefined}
      >
        {code ? (
          <img src={code.image} alt={t('online.qrCode')} draggable={false} />
        ) : phase === 'loading' ? (
          <Spinner size="small" aria-label={t('online.qrLoading')} />
        ) : null}
      </span>
      <div className={styles.steps}>
        <Body1>{t(copy.hint)}</Body1>
        <span className={styles.risk}>
          <ShieldError16Regular aria-hidden />
          {t(copy.risk)}
        </span>
        {note && (
          <span className={styles.note} role="status">
            {note}
          </span>
        )}
        <div>
          <Button
            className={viewControls.field}
            disabled={phase === 'loading'}
            onClick={login.refresh}
          >
            {t('online.qrRefresh')}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PreferredPlatformCard({ platforms }: { readonly platforms: readonly MusicPlatform[] }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const preferred = useAtomValueRawSync(PREFERRED_PLATFORM.atom);
  return (
    <SettingsCard
      icon={<CloudCheckmark20Regular />}
      title={t('online.preferredPlatform')}
      description={t('online.preferredPlatformDetail')}
      field
    >
      {(ids) => (
        <SettingsSelect<MusicPlatform | 'auto'>
          {...ids}
          options={[
            { value: 'auto', label: t('online.preferredPlatformAuto') },
            ...platforms.map((value) => ({ value, label: platformName(t, value) })),
          ]}
          value={preferred && platforms.includes(preferred) ? preferred : 'auto'}
          onChange={(value) => PREFERRED_PLATFORM.set(store, value === 'auto' ? null : value)}
        />
      )}
    </SettingsCard>
  );
}

function QualityCard() {
  const t = useAtomValueRawSync(translateAtom);
  const quality = useAtomValueRawSync(ONLINE_QUALITY.atom);
  const service = useService(onlineQualityKey);
  return (
    <SettingsCard
      icon={<HeadphonesSoundWave20Regular />}
      title={t('online.defaultQuality')}
      description={t('online.defaultQualityDetail')}
      field
      feedback={
        <SettingsSaveNotice persistence={service.persistence} keys={[ONLINE_QUALITY.key]} />
      }
    >
      {(ids) => (
        <SettingsSelect
          {...ids}
          options={MUSIC_QUALITIES.map((value) => ({ value, label: t(QUALITY_LABELS[value]) }))}
          value={quality}
          onChange={(value) => void service.set(value)}
        />
      )}
    </SettingsCard>
  );
}

function AppleMixCard({ mixes }: { readonly mixes: readonly SpatialMix[] }) {
  const t = useAtomValueRawSync(translateAtom);
  const preferred = useAtomValueRawSync(APPLE_MIX.atom);
  const service = useService(onlineQualityKey);
  const options: readonly AudioMix[] = ['stereo', ...mixes];
  return (
    <SettingsCard
      icon={<SoundWaveCircle20Regular />}
      title={t('online.mix.title')}
      description={t('online.mix.description')}
      field
      feedback={<SettingsSaveNotice persistence={service.persistence} keys={[APPLE_MIX.key]} />}
    >
      {() => (
        <SettingsSegmented
          label={t('online.mix.title')}
          value={options.includes(preferred) ? preferred : 'stereo'}
          options={options.map((value) => ({ value, label: t(`online.mix.${value}`) }))}
          onChange={(value) => void service.setMix(value)}
        />
      )}
    </SettingsCard>
  );
}

function SearchOnlineCard() {
  const t = useAtomValueRawSync(translateAtom);
  const enabled = useAtomValueRawSync(SEARCH_ONLINE.atom);
  const service = useService(searchOnlinePrefKey);
  return (
    <SettingsCard
      icon={<Search20Regular />}
      title={t('online.searchInclude')}
      description={t('online.searchIncludeDetail')}
      feedback={<SettingsSaveNotice persistence={service.persistence} keys={[SEARCH_ONLINE.key]} />}
    >
      {({ labelId, descriptionId }) => (
        <Switch
          checked={enabled}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          onChange={(_, data) => void service.set(data.checked)}
        />
      )}
    </SettingsCard>
  );
}

function UnblockCard() {
  const t = useAtomValueRawSync(translateAtom);
  const client = useService(musicClientKey);
  const status = useService(musicStatusKey);
  const state = useAtomValueRawSync(status.state);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // 补全由网易云模块提供，没装时改不了
  const missing = state.status === 'ready' && state.music.ncm === 'missing';
  const change = (enabled: boolean) => {
    setBusy(true);
    setFailed(false);
    void client
      .setUnblock(enabled)
      .then(
        (next) => status.apply(next),
        () => {
          setFailed(true);
          // 没答上不等于没改成：重读一次，开关照后端此刻的值显示
          status.refresh();
        },
      )
      .finally(() => setBusy(false));
  };
  return (
    <SettingsCard
      icon={<Wand20Regular />}
      title={t('online.unblock')}
      // 风险说明出错时也留着；服务不可用或没装模块时，说明换成原因
      description={t(
        state.status === 'failed'
          ? 'online.unavailableDetail'
          : missing
            ? 'online.unblockNeedsNcm'
            : 'online.unblockDetail',
      )}
      feedback={
        // 播报区常驻、出错时才写字：与文字同时挂上的播报区，读屏多半不念
        <span className={styles.failure} role="status">
          {failed ? t('online.changeFailed') : ''}
        </span>
      }
    >
      {({ labelId, descriptionId }) =>
        state.status === 'ready' ? (
          <Switch
            checked={state.music.unblock}
            disabled={busy || missing}
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            onChange={(_, data) => change(data.checked)}
          />
        ) : state.status === 'unknown' ? (
          // 还没读到时不画开关：画成关着就是一个可能不对的值
          <Spinner size="tiny" aria-label={t('album.loading')} />
        ) : null
      }
    </SettingsCard>
  );
}
