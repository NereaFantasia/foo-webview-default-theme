import { Button, Switch } from '@fluentui/react-components';
import { Globe20Regular, Open20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { BiographyOnlineSetting } from '../library/biography/BiographyPanel.tsx';
import {
  LastfmKeySetting,
  lastfmKeyStatus,
} from '../library/biography/lastfm-api/LastfmKeySetting.tsx';
import { BIOGRAPHY_SOURCE_KEY } from '../library/biography/biographySourcePrefs.ts';
import { OnlineSettingsContext } from '../settings/onlineSettingsContext.ts';
import { settingsNavKey } from '../settings/settingsNav.ts';
import { useService } from '../kit/useService.ts';
import { artistAlbumsKey } from '../library/online/artistAlbums.ts';
import { onlineListsKey } from '../playback/onlineLists.ts';
import { SettingsCard } from '../settings/SettingsCard.tsx';
import { SettingsExpander } from '../settings/SettingsExpander.tsx';
import { SettingsRow } from '../settings/SettingsRow.tsx';
import { useHostAbsent } from '../settings/useHostAbsent.ts';
import { EXTERNAL_LINK_CONFIRM } from '../kit/external-link/externalLinkGate.ts';
import { OnboardingBiographyContext } from '../settings/onboarding/onboardingSlots.ts';
import { SettingsSaveNotice } from '../settings/SettingsSaveNotice.tsx';
import { LASTFM_KEY_PREF } from '../library/biography/lastfm-api/lastfmKey.ts';
import { RightCardBiographyContext } from '../shell/right-card/rightCardContext.ts';
import type { AppServices } from './services.ts';
import { startBiographyIntegration, type BiographyIntegration } from './biographyIntegration.ts';
import { ArtistsRoot } from './ArtistsRoot.tsx';
import { BiographyContent } from './BiographyContent.tsx';
import {
  BiographyFallbackRow,
  BiographyLanguageRow,
  BiographyMotionRow,
  BiographySourceRow,
} from './BiographySourceRows.tsx';
import { ExternalLinkProvider } from '../kit/external-link/ExternalLinkProvider.tsx';
import { useCommand } from '../nav/useCommand.ts';
import { BACK_KEYS, BACK_BUTTON, FORWARD_KEYS, FORWARD_BUTTON } from '../nav/navCommands.ts';
import { escapeOnOtherSurface } from '../nav/surfaceFocus.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';

function LastfmKeyRow({
  integration,
  online,
}: {
  readonly integration: BiographyIntegration;
  readonly online: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const key = useAtomValueRawSync(integration.lastfmKey.key);
  const check = useAtomValueRawSync(integration.lastfmKey.check);
  const checkDetail = useAtomValueRawSync(integration.lastfmKey.checkDetail);
  const status = lastfmKeyStatus(key, check, online, t, checkDetail);
  return (
    <SettingsRow
      title={t('biography.lastfmKey')}
      description={status.text}
      error={status.error}
      disabled={!online}
      field
    >
      {(ids) => <LastfmKeySetting {...ids} service={integration.lastfmKey} online={online} t={t} />}
    </SettingsRow>
  );
}

/** 隐私说明按来源写；Apple 来源打开了 Last.fm 补全时，后面再加一句发给 MusicBrainz 与 Last.fm 的说明 */
function usePrivacy(integration: BiographyIntegration): string {
  const t = useAtomValueRawSync(translateAtom);
  const source = useAtomValueRawSync(integration.sourcePrefs.source);
  const fallback = useAtomValueRawSync(integration.sourcePrefs.lastfmFallback);
  if (source !== 'apple') return t('biography.privacy');
  return fallback
    ? `${t('biography.privacyApple')} ${t('biography.privacyLastfmFallback')}`
    : t('biography.privacyApple');
}

/** 新人引导的独立开关卡，和设置页共用开关逻辑，说明行写清数据发给谁 */
function BiographyOnlineCard({
  integration,
  inputRef,
}: {
  readonly integration: BiographyIntegration;
  readonly inputRef?: Ref<HTMLInputElement>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const privacy = usePrivacy(integration);
  return (
    <SettingsCard icon={<Globe20Regular />} title={t('biography.online')} description={privacy}>
      {({ labelId }) => (
        <BiographyOnlineSetting
          prefs={integration.prefs}
          t={t}
          labelId={labelId}
          inputRef={inputRef}
        />
      )}
    </SettingsCard>
  );
}

function BiographySetting({ integration }: { readonly integration: BiographyIntegration }) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const prefs = useAtomValueRawSync(integration.prefs.state);
  const cache = useAtomValueRawSync(integration.cacheState);
  const key = useAtomValueRawSync(integration.lastfmKey.key);
  const check = useAtomValueRawSync(integration.lastfmKey.check);
  const checkDetail = useAtomValueRawSync(integration.lastfmKey.checkDetail);
  const keyStatus = lastfmKeyStatus(key, check, prefs.enabled, t, checkDetail);
  const source = useAtomValueRawSync(integration.sourcePrefs.source);
  const fallback = useAtomValueRawSync(integration.sourcePrefs.lastfmFallback);
  // 来源是 Last.fm，或 Apple 来源打开了 Last.fm 补全时，才用得上 Last.fm 密钥
  const lastfm = source === 'lastfm' || fallback;
  const privacy = usePrivacy(integration);
  const error = prefs.failed
    ? t('biography.prefsFailed')
    : lastfm && keyStatus.error
      ? keyStatus.text
      : cache.failed
        ? t('biography.cacheClearFailed')
        : undefined;
  const requested = useAtomValueRawSync(integration.settingsRequested);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!requested || !prefs.loaded || prefs.busy || !input.current) return;
    input.current.focus({ preventScroll: true });
    integration.settingsFocused();
  }, [requested, prefs.loaded, prefs.busy, integration]);
  const size = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(
    cache.bytes / 1024,
  );
  const summary = !cache.loaded
    ? t('biography.cacheLoading')
    : cache.clearing
      ? t('biography.cacheClearing')
      : cache.failed
        ? t('biography.cacheClearFailed')
        : `${cache.count} ${t('biography.cacheEntries')} · ${size} KiB`;
  return (
    <>
      <SettingsExpander
        icon={<Globe20Regular />}
        title={t('biography.online')}
        description={[privacy, error].filter(Boolean).join(' ')}
        error={error !== undefined}
        feedback={
          <>
            <SettingsSaveNotice
              persistence={integration.sourcePrefs.persistence}
              keys={[BIOGRAPHY_SOURCE_KEY]}
            />
            <SettingsSaveNotice
              persistence={integration.lastfmKey.persistence}
              keys={[LASTFM_KEY_PREF.key]}
            />
          </>
        }
        control={({ labelId }) => (
          <BiographyOnlineSetting
            prefs={integration.prefs}
            t={t}
            labelId={labelId}
            inputRef={input}
          />
        )}
      >
        <BiographySourceRow integration={integration} />
        <BiographyFallbackRow integration={integration} />
        <BiographyMotionRow integration={integration} />
        <BiographyLanguageRow integration={integration} />
        {lastfm && <LastfmKeyRow integration={integration} online={prefs.enabled} />}
        <SettingsRow title={t('biography.cache')} description={summary} error={cache.failed}>
          {() => (
            <Button
              className={viewControls.field}
              disabled={!cache.loaded || cache.clearing}
              onClick={() => void integration.clearCache()}
            >
              {t('biography.clearCache')}
            </Button>
          )}
        </SettingsRow>
      </SettingsExpander>
      <ExternalConfirmationCard integration={integration} />
    </>
  );
}

function ExternalConfirmationCard({ integration }: { readonly integration: BiographyIntegration }) {
  const t = useAtomValueRawSync(translateAtom);
  const enabled = useAtomValueRawSync(EXTERNAL_LINK_CONFIRM.atom);
  const absent = useHostAbsent();
  const [loaded, setLoaded] = useState(false);
  const links = integration.links;
  useEffect(() => {
    let alive = true;
    void links.ready.then(() => {
      if (alive) setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [links]);
  return (
    <SettingsCard
      icon={<Open20Regular />}
      title={t('settings.confirmExternal')}
      description={absent ? t('settings.needsHost') : undefined}
      feedback={
        <SettingsSaveNotice persistence={links.persistence} keys={[EXTERNAL_LINK_CONFIRM.key]} />
      }
    >
      {({ labelId, descriptionId }) => (
        <Switch
          checked={enabled}
          disabled={absent || !loaded}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          onChange={(_, data) => links.setConfirmation(data.checked)}
        />
      )}
    </SettingsCard>
  );
}

export function BiographyRoot({
  services,
  children,
}: {
  readonly services: AppServices;
  readonly children: ReactNode;
}) {
  const [integration, setIntegration] = useState<BiographyIntegration | null>(null);
  const { store, rightCard, configWriter, appleMusic, musicbrainz } = services;
  const settingsNav = useService(settingsNavKey);
  const artistAlbums = useService(artistAlbumsKey);
  const onlineLists = useService(onlineListsKey);
  const externalOpen = () => !!integration && store.get(integration.links.prompt) !== null;
  useCommand({
    id: 'biography.external.close',
    layer: 'overlay',
    keys: [{ key: 'Escape' }, ...BACK_KEYS],
    buttons: [BACK_BUTTON],
    enabled: (input) => externalOpen() && !escapeOnOtherSurface(input, null),
    run: () => integration?.links.cancel(),
  });
  useCommand({
    id: 'biography.external.forward',
    layer: 'overlay',
    keys: FORWARD_KEYS,
    buttons: [FORWARD_BUTTON],
    enabled: externalOpen,
    run: () => {},
  });
  // 在布局阶段建：下面的界面要等它才画，放到绘制之后会先空白一帧
  useLayoutEffect(() => {
    // 每次挂载建立新实例，清理后重挂不能复用已释放的订阅
    const next = startBiographyIntegration({
      store,
      rightCard,
      settingsNav,
      configWriter,
      artistAlbums,
      onlineLists,
      appleMusic,
      musicbrainz,
    });
    setIntegration(next);
    return () => next.dispose();
  }, [
    store,
    rightCard,
    settingsNav,
    configWriter,
    artistAlbums,
    onlineLists,
    appleMusic,
    musicbrainz,
  ]);
  // 外链与艺人服务挂好之前不画下面的界面：刷新后第一页可能就是设置的「关于」或艺人页，它们一挂上就要用
  if (!integration) return null;
  return (
    <ExternalLinkProvider service={integration.links}>
      <OnlineSettingsContext value={<BiographySetting integration={integration} />}>
        <OnboardingBiographyContext value={<BiographyOnlineCard integration={integration} />}>
          <RightCardBiographyContext
            value={<BiographyContent integration={integration} rightCard={rightCard} />}
          >
            <ArtistsRoot services={services} biography={integration}>
              {children}
            </ArtistsRoot>
          </RightCardBiographyContext>
        </OnboardingBiographyContext>
      </OnlineSettingsContext>
    </ExternalLinkProvider>
  );
}
