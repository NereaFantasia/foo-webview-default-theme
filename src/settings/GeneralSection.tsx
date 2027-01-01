import { Switch } from '@fluentui/react-components';
import {
  ArrowMinimize20Regular,
  Cloud20Regular,
  DoorArrowRight20Regular,
  FolderOpen20Regular,
  MusicNote220Regular,
  Options20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useContext, type ReactElement } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { PLACE_LABELS } from '../nav/places.ts';
import {
  chooseStartPlace,
  START_PLACE_CHOICES,
  START_PLACE_STORAGE_KEY,
  startPlaceAtom,
} from '../nav/startPlace.ts';
import {
  LISTEN_LOCAL_KEY,
  LISTEN_ONLINE_KEY,
  listenLocalAtom,
  listenOnlineAtom,
  setListenLocal,
  setListenOnline,
} from '../playback/listenHistory.ts';
import { trayAtom, trayKey } from '../playback/tray.ts';
import {
  chooseTrayClick,
  TRAY_CLICK_ACTIONS,
  TRAY_CLICKS_KEY,
  trayClicksAtom,
  type TrayClickAction,
  type TrayClicks,
  type TrayGesture,
} from '../playback/trayClicks.ts';
import type { TraySwitch } from '../playback/traySwitches.ts';
import { openLibraryPreferences } from '../host/libraryContract.ts';
import { openPreferences } from '../host/preferences.ts';
import { LanguageCard } from './LanguageCard.tsx';
import {
  AlbumLookupsCard,
  AnalysisCacheCard,
  CoverCacheCard,
  MusicCacheCard,
  SpectrogramCacheCard,
} from './CacheUsageCards.tsx';
import { LyricsCacheCard } from './LyricsCacheCards.tsx';
import { RemindersCard } from './RemindersCard.tsx';
import { DefaultLyricsDataCard, ListenHistoryDataCard } from './UserDataCards.tsx';
import {
  LibraryMirrorSettingsContext,
  LibrarySectionSettingsContext,
} from './libraryMirrorSettingsContext.ts';
import { SettingsActionCard } from './SettingsActionCard.tsx';
import { SettingsBackupCard } from './SettingsBackupCard.tsx';
import { SettingsCard, type SettingsCardIds } from './SettingsCard.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsSubheading } from './SettingsSubheading.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { LocalSaveNotice } from './SettingsSaveNotice.tsx';
import { useService } from '../kit/useService.ts';

interface TraySwitchState {
  readonly description: string | undefined;
  readonly error: boolean;
  control(ids: SettingsCardIds): ReactElement;
}

/**
 * 托盘的一只开关。确定没有宿主时禁用并写明原因；宿主没接受这只开关、或已生效但没存下时，说明行写出
 * 错误，开关仍显示用户拨到的那一边。设置页的子行与新人引导的卡共用这一份
 */
function useTraySwitch(name: TraySwitch): TraySwitchState {
  const t = useAtomValueRawSync(translateAtom);
  const { status, failure, switches, unsaved } = useAtomValueRawSync(trayAtom);
  const tray = useService(trayKey);
  const absent = status === 'disconnected';
  const rejected = !absent && failure === name;
  const notSaved = !absent && unsaved[name];
  return {
    description: absent
      ? t('settings.needsHost')
      : rejected
        ? t('settings.trayRejected')
        : notSaved
          ? t('settings.trayUnsaved')
          : undefined,
    error: rejected || notSaved,
    control: ({ labelId, descriptionId }) => (
      <Switch
        checked={switches[name]}
        disabled={absent}
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        onChange={(_, data) => void tray.setSwitch(name, data.checked)}
      />
    ),
  };
}

interface TraySwitchCardProps {
  readonly name: TraySwitch;
  readonly icon: ReactElement;
  readonly title: string;
}

/** 托盘的一只开关单独成卡，新人引导用 */
export function TraySwitchCard({ name, icon, title }: TraySwitchCardProps) {
  const state = useTraySwitch(name);
  return (
    <SettingsCard icon={icon} title={title} description={state.description} error={state.error}>
      {state.control}
    </SettingsCard>
  );
}

function TraySwitchRow({ name, title }: Omit<TraySwitchCardProps, 'icon'>) {
  const state = useTraySwitch(name);
  return (
    <SettingsRow title={title} description={state.description} error={state.error}>
      {state.control}
    </SettingsRow>
  );
}

const GESTURE_LABELS: Readonly<Record<TrayGesture, MessageKey>> = {
  click: 'settings.trayClick',
  doubleClick: 'settings.trayDoubleClick',
  middleClick: 'settings.trayMiddleClick',
};

const ACTION_LABELS: Readonly<Record<TrayClickAction, MessageKey>> = {
  toggleMainWindow: 'settings.trayToggleWindow',
  showMainWindow: 'settings.trayShowWindow',
  'play-pause': 'tray.playPause',
  previous: 'tray.previous',
  next: 'tray.next',
  'toggle-mute': 'player.mute',
  followClick: 'settings.trayFollowClick',
  none: 'settings.trayNoAction',
};

/** 点击托盘图标做什么 */
function TrayClickRow<G extends TrayGesture>({
  gesture,
  actions,
}: {
  readonly gesture: G;
  readonly actions: readonly TrayClicks[G][];
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { status } = useAtomValueRawSync(trayAtom);
  const action = useAtomValueRawSync(trayClicksAtom)[gesture];
  const store = useStore();
  return (
    <SettingsRow title={t(GESTURE_LABELS[gesture])} field>
      {(ids) => (
        <SettingsSelect<TrayClicks[G]>
          {...ids}
          options={actions.map((value) => ({ value, label: t(ACTION_LABELS[value]) }))}
          value={action}
          disabled={status === 'disconnected'}
          onChange={(next) => chooseTrayClick(store, gesture, next)}
        />
      )}
    </SettingsRow>
  );
}

/** 托盘的两只开关与图标的点击动作收在一张卡里；哪一项出错，卡头写同一条错误，收起时也看得见 */
function TrayExpander() {
  const t = useAtomValueRawSync(translateAtom);
  const minimize = useTraySwitch('minimizeToTray');
  const close = useTraySwitch('closeToTray');
  const rejected = useAtomValueRawSync(trayAtom).failure === 'click';
  const failed = [minimize, close].find((state) => state.error);
  return (
    <SettingsExpander
      icon={<ArrowMinimize20Regular />}
      title={t('settings.tray')}
      description={failed?.description ?? (rejected ? t('settings.trayRejected') : undefined)}
      error={failed !== undefined || rejected}
      feedback={<LocalSaveNotice keys={[TRAY_CLICKS_KEY]} />}
    >
      <TraySwitchRow name="minimizeToTray" title={t('settings.minimizeToTray')} />
      <TraySwitchRow name="closeToTray" title={t('settings.closeToTray')} />
      <TrayClickRow gesture="click" actions={TRAY_CLICK_ACTIONS.click} />
      <TrayClickRow gesture="doubleClick" actions={TRAY_CLICK_ACTIONS.doubleClick} />
      <TrayClickRow gesture="middleClick" actions={TRAY_CLICK_ACTIONS.middleClick} />
    </SettingsExpander>
  );
}

/** 打开窗口时落在哪个地点；换了下次打开窗口时生效 */
function StartPlaceCard() {
  const t = useAtomValueRawSync(translateAtom);
  const place = useAtomValueRawSync(startPlaceAtom);
  const store = useStore();
  return (
    <SettingsCard
      icon={<DoorArrowRight20Regular />}
      title={t('settings.startPlace')}
      feedback={<LocalSaveNotice keys={[START_PLACE_STORAGE_KEY]} />}
      field
    >
      {(ids) => (
        <SettingsSelect
          {...ids}
          options={START_PLACE_CHOICES.map((value) => ({
            value,
            label: t(value === 'last' ? 'settings.startPlaceLast' : PLACE_LABELS[value]),
          }))}
          value={place}
          onChange={(value) => chooseStartPlace(store, value)}
        />
      )}
    </SettingsCard>
  );
}

/** 收听记录记哪些歌曲，在线与本地各一只开关。关掉后已有的记录保留 */
function ListenHistoryCards() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const online = useAtomValueRawSync(listenOnlineAtom);
  const local = useAtomValueRawSync(listenLocalAtom);
  return (
    <>
      <SettingsCard
        icon={<Cloud20Regular />}
        title={t('settings.listenOnline')}
        description={t('settings.listenOnlineDetail')}
        feedback={<LocalSaveNotice keys={[LISTEN_ONLINE_KEY]} />}
      >
        {({ labelId, descriptionId }) => (
          <Switch
            checked={online}
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            onChange={(_, data) => setListenOnline(store, data.checked)}
          />
        )}
      </SettingsCard>
      <SettingsCard
        icon={<MusicNote220Regular />}
        title={t('settings.listenLocal')}
        feedback={<LocalSaveNotice keys={[LISTEN_LOCAL_KEY]} />}
      >
        {({ labelId, descriptionId }) => (
          <Switch
            checked={local}
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            onChange={(_, data) => setListenLocal(store, data.checked)}
          />
        )}
      </SettingsCard>
    </>
  );
}

/**
 * 「常规」一组：「应用」是界面语言、启动时打开、托盘与已关闭的提醒；之后是装配层放进来的「媒体库」一节；「缓存」是各份缓存的占用；「个人数据」是收听记录的范围与占用、默认歌词与时间校正，以及设置的备份与还原；末尾「相关设置」是去 foobar2000 自己的设置的两个入口
 */
export function GeneralSection() {
  const t = useAtomValueRawSync(translateAtom);
  const mirrorCard = useContext(LibraryMirrorSettingsContext);
  const librarySection = useContext(LibrarySectionSettingsContext);
  return (
    <>
      <SettingsSubheading>{t('settings.subApp')}</SettingsSubheading>
      <LanguageCard />
      <StartPlaceCard />
      <TrayExpander />
      <RemindersCard />
      {librarySection}
      <SettingsSubheading>{t('settings.cache')}</SettingsSubheading>
      {mirrorCard}
      <LyricsCacheCard />
      <MusicCacheCard />
      <CoverCacheCard />
      <AnalysisCacheCard />
      <SpectrogramCacheCard />
      <AlbumLookupsCard />
      <SettingsSubheading>{t('settings.personalData')}</SettingsSubheading>
      <ListenHistoryCards />
      <ListenHistoryDataCard />
      <DefaultLyricsDataCard />
      <SettingsBackupCard />
      <SettingsSubheading>{t('settings.related')}</SettingsSubheading>
      <SettingsActionCard
        icon={<FolderOpen20Regular />}
        title={t('settings.libraryFolders')}
        failedText="settings.openFailed"
        run={() => openLibraryPreferences()}
      />
      <SettingsActionCard
        icon={<Options20Regular />}
        title={t('settings.preferences')}
        failedText="settings.openFailed"
        run={() => openPreferences()}
      />
    </>
  );
}
