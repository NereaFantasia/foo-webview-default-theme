import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
} from '@fluentui/react-components';
import { Bookmark20Regular, Delete20Regular, History20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState, type ReactElement } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { useService } from '../kit/useService.ts';
import { lyricsArchiveKey } from '../lyrics/lyricsArchive.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { listenHistoryKey } from '../playback/listenHistory.ts';
import { backendStateKey } from '../server/backendConnection.ts';
import type { StoreUsage } from '../server/storeUsage.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { SettingsCard } from './SettingsCard.tsx';

const MIB = 1024 * 1024;

type Usage =
  | { readonly status: 'loading' | 'clearing' | 'failed' | 'clear-failed' }
  | ({ readonly status: 'ready' } & StoreUsage);

const STATUS_TEXT = {
  loading: 'settings.usageLoading',
  clearing: 'settings.usageClearing',
  failed: 'settings.usageReadFailed',
  'clear-failed': 'settings.usageClearFailed',
} as const;

interface UserDataSource {
  usage(): Promise<StoreUsage>;
  clear(): Promise<void>;
}

const sizeOf = (bytes: number) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / MIB);

/** 设置 ›「常规」›「个人数据」里的收听记录。记录没有落盘时，说明行改写这件事并按错误样式显示 */
export function ListenHistoryDataCard() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const history = useService(listenHistoryKey);
  const backend = useService(backendStateKey);
  const available = useAtomValueRawSync(backend.port) !== null;
  const unsaved = useAtomValueRawSync(history.unsaved);
  return (
    <UserDataCard
      icon={<History20Regular />}
      title={t('settings.listenHistory')}
      source={history}
      available={available}
      alert={unsaved ? t('info.listenHistoryUnsavedDetail') : undefined}
      describe={(usage) =>
        t(plural(usage.count, 'settings.listenHistoryUsageOne', 'settings.listenHistoryUsage'), {
          count: usage.count,
          size: sizeOf(usage.bytes),
        })
      }
      confirm={{
        title: 'settings.clearListenHistoryTitle',
        message: 'settings.clearListenHistoryMessage',
      }}
    />
  );
}

/** 设置 ›「常规」›「个人数据」里各曲目的默认歌词与时间校正，存在宿主 config 里 */
export function DefaultLyricsDataCard() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const archive = useService(lyricsArchiveKey);
  return (
    <UserDataCard
      icon={<Bookmark20Regular />}
      title={t('settings.defaultLyrics')}
      source={archive}
      available
      describe={(usage) =>
        t(plural(usage.count, 'settings.defaultLyricsUsageOne', 'settings.defaultLyricsUsage'), {
          count: usage.count,
          size: sizeOf(usage.bytes),
        })
      }
      confirm={{
        title: 'settings.clearDefaultLyricsTitle',
        message: 'settings.clearDefaultLyricsMessage',
      }}
    />
  );
}

/** 用户数据的卡：说明行显示占用，清除前要确认，确认框打开时焦点在取消键 */
function UserDataCard({
  icon,
  title,
  source,
  available,
  describe,
  alert,
  confirm,
}: {
  readonly icon: ReactElement;
  readonly title: string;
  readonly source: UserDataSource;
  /** 为假时说明行写本地服务未就绪，清除键不可用 */
  readonly available: boolean;
  describe(usage: StoreUsage): string;
  /** 有值时说明行写这句，按错误样式显示 */
  readonly alert?: string | undefined;
  readonly confirm: { readonly title: MessageKey; readonly message: MessageKey };
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const [usage, setUsage] = useState<Usage>({ status: 'loading' });
  const [round, setRound] = useState(0);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!available) return;
    let live = true;
    source.usage().then(
      (next) => live && setUsage({ status: 'ready', ...next }),
      () => live && setUsage({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [available, source, round]);
  const clear = async () => {
    setConfirming(false);
    setUsage({ status: 'clearing' });
    try {
      await source.clear();
    } catch {
      setUsage({ status: 'clear-failed' });
      return;
    }
    setUsage({ status: 'loading' });
    setRound((value) => value + 1);
  };
  const failed = available && (usage.status === 'failed' || usage.status === 'clear-failed');
  const busy = usage.status === 'loading' || usage.status === 'clearing';
  const description = !available
    ? t('settings.usageUnavailable')
    : (alert ?? (usage.status === 'ready' ? describe(usage) : t(STATUS_TEXT[usage.status])));
  return (
    <>
      <SettingsCard
        icon={icon}
        title={title}
        description={description}
        error={failed || alert !== undefined}
      >
        {({ labelId, descriptionId }) => (
          <Button
            className={controls.field}
            icon={<Delete20Regular />}
            aria-describedby={[labelId, descriptionId].filter(Boolean).join(' ')}
            disabled={!available || busy}
            onClick={() => setConfirming(true)}
          >
            {t('settings.clear')}
          </Button>
        )}
      </SettingsCard>
      <Dialog
        open={confirming}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open) setConfirming(false);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t(confirm.title)}</DialogTitle>
            <DialogContent>{t(confirm.message)}</DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => void clear()}>
                {t('settings.clear')}
              </Button>
              <Button
                className={controls.field}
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
