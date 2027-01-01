import { atom, type Atom } from 'jotai/vanilla';
import type { SourcedNotice } from '../host/infoCenter.ts';
import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import type { AppleMusicService } from '../playback/appleMusic.ts';
import {
  MODULE_NAMES,
  MUSIC_MODULES,
  type MusicComponentsService,
} from '../playback/musicComponents.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import { componentOf } from '../server/ncmComponent.ts';
import type { DownloadHalt, DownloadState } from '../track/download/downloads.ts';
import { downloadEnabledAtom } from '../track/download/prefs.ts';
import { stopKey } from '../track/download/reasons.ts';
import type { PluginUpdateStatus } from '../update/pluginUpdater.ts';
import type { UpdateMode } from '../update/updatePrefs.ts';

const HALTS: Readonly<Record<DownloadHalt, MessageKey>> = {
  write: 'info.downloadsWrite',
  full: 'info.downloadsFull',
  tempFull: 'info.downloadsTempFull',
  offline: 'info.downloadsOffline',
  pattern: 'info.downloadsPattern',
};

/** 更新方式是「手动检查」时，查到新版不提醒，可以换回正式版时也不提醒；装过而没成的照样提醒 */
function pluginNotice(status: PluginUpdateStatus, mode: UpdateMode): SourcedNotice | null {
  if (status.phase === 'available') {
    const params = { version: status.version };
    if (status.failure !== undefined)
      return { kind: 'pluginFailed', params, detail: 'info.pluginNotInstalled' };
    return mode === 'off' || status.rollback ? null : { kind: 'pluginAvailable', params };
  }
  if (status.phase !== 'transaction') return null;
  if (status.transaction.phase === 'needsRepair') return { kind: 'pluginUnrepaired' };
  return status.transaction.phase === 'rolledBack' ? { kind: 'pluginFailed' } : null;
}

export interface NoticeSources {
  readonly plugin: { readonly status: Atom<PluginUpdateStatus> };
  readonly mode: Atom<UpdateMode>;
  readonly apple: Pick<AppleMusicService, 'account'>;
  readonly downloads: { readonly state: Atom<DownloadState> };
  readonly modules: Pick<MusicComponentsService, 'state'>;
}

/** 组件与在线音乐模块的更新、Apple Music 登录与下载队列里要用户处理的状态，换成消息中心的条目 */
export function sourcedNotices({
  plugin,
  mode,
  apple,
  downloads,
  modules,
}: NoticeSources): Atom<readonly SourcedNotice[]> {
  // 下载途中每收到一段数据队列状态就换一次，这三项的引用不变，消息不跟着重算
  const items = atom((get) => get(downloads.state).items);
  const halted = atom((get) => get(downloads.state).halted);
  const stopped = atom((get) => get(downloads.state).stopped);
  const paused = atom((get): SourcedNotice | null => {
    if (!get(downloadEnabledAtom)) return null;
    const waiting = get(items).filter((item) => item.status === 'waiting');
    const halt = get(halted);
    if (halt && waiting.length) return { kind: 'downloadsPaused', detail: HALTS[halt] };
    const codes = get(stopped);
    const [platform, ...others] = new Set(
      waiting.map((item) => item.track.ref.platform).filter((name) => codes[name]),
    );
    const code = platform && codes[platform];
    if (!code) return null;
    return others.length
      ? {
          kind: 'downloadsPartlyPaused',
          params: { count: others.length + 1 },
          detail: 'info.downloadsPlatforms',
        }
      : {
          kind: 'downloadsPartlyPaused',
          params: { platform: platformName(get(translateAtom), platform) },
          detail: stopKey(code),
        };
  });
  /**
   * 各模块合成一条：已下载的都提醒重启；可以更新的在更新方式是「仅提醒」时提醒，是「自动」时只在没下成时提醒。
   * 新版本加载不了时旧版本照常可用，只在模块卡里写明
   */
  const moduleNotices = atom((get): SourcedNotice[] => {
    const state = get(modules.state);
    if (state.status !== 'ready') return [];
    const updates = MUSIC_MODULES.flatMap((name) => {
      const { update, revert } = componentOf(state.components, name);
      return update ? [{ name, update, revert }] : [];
    });
    const way = get(mode);
    const ready = updates.filter(
      ({ update }) => update.phase === 'installed' && update.failure === null,
    );
    const available = updates.filter(
      ({ update, revert }) =>
        update.phase === 'missing' &&
        !revert &&
        (way === 'notify' || (way === 'auto' && update.failure !== null)),
    );
    const t = get(translateAtom);
    const list = new Intl.ListFormat(get(localeAtom).active, { type: 'conjunction' });
    return (
      [
        ['moduleReady', ready],
        ['moduleAvailable', available],
      ] as const
    ).flatMap(([kind, found]) =>
      found.length
        ? [
            {
              kind,
              params: { modules: list.format(found.map((item) => t(MODULE_NAMES[item.name]))) },
            },
          ]
        : [],
    );
  });
  return atom((get) => {
    const notices: SourcedNotice[] = [];
    const update = pluginNotice(get(plugin.status), get(mode));
    if (update) notices.push(update);
    notices.push(...get(moduleNotices));
    if (get(apple.account).status === 'expired') notices.push({ kind: 'loginExpired' });
    const download = get(paused);
    if (download) notices.push(download);
    return notices;
  });
}
