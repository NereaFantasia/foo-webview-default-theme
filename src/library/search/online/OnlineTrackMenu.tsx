import { Copy16Regular, Video16Regular } from '@fluentui/react-icons';
import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { settle } from '../../../host/hostCall.ts';
import type { MessageKey } from '../../../i18n/en.ts';
import { translateAtom } from '../../../i18n/locale.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import { ContextMenu } from '../../../kit/context-menu/ContextMenu.tsx';
import type { ContextMenuEntry } from '../../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../../kit/useService.ts';
import { MENU_SURFACE_MOTION } from '../../../motion/MenuMotion.tsx';
import { historyKey } from '../../../nav/navHistory.ts';
import { playNextBlockedAtom } from '../../../playback/playSequence.ts';
import { onlineSeed } from '../../../playback/radioSeed.ts';
import type { MusicTrack } from '../../../server/musicObjects.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { useDownloadMenu } from '../../../track/download/useDownloadMenu.ts';
import { musicTrackLinks } from '../../../track/trackLinks.ts';
import type { FavoritePlace } from '../../../playback/accountFavorites.ts';
import { useCreateStation } from '../../../track/useCreateStation.ts';
import { useFavoriteMenu } from '../../../track/useFavoriteMenu.ts';
import {
  arrangeTrackMenu,
  GO_TO_ITEMS,
  trackMenuEntries,
  type TrackMenuItem,
} from '../../../track/trackMenuEntries.ts';
import { useLinkedGoTo } from '../../../track/useTrackGoTo.ts';
import { artistNames } from './OnlineItems.tsx';
import { useFindElsewhere } from './useFindElsewhere.ts';
import { usePlayMv } from './usePlayMv.ts';
import { onlinePlayKey } from './onlinePlay.ts';

export interface OnlineTrackMenuProps {
  readonly menu: {
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
    /** 见 `ContextMenu` 的 `modal`。曲目画成卡片时给，曲目行不给 */
    readonly modal?: boolean;
  } | null;
  onClose(): void;
  /** 「播放」由页面定：只有一首时从它起播整页已加载的结果，多首时只播所选 */
  onPlay(tracks: readonly MusicTrack[]): void;
  /** 下一首播放与加入队列的结果，由页面写提示 */
  onQueued(ok: boolean): void;
  /** 收藏页用：「收藏」固定管这一处 */
  readonly favoritePlace?: FavoritePlace | undefined;
  /** 「转到专辑」按从 Apple 账号的资料库打开 */
  readonly library?: boolean | undefined;
  /** 「播放 MV」取不到 MV 或没能起播时调用；没给时不提示 */
  onFailed?(message: MessageKey): void;
  /** 不出「下载」与「打开所在文件夹」：下载页里的曲目已在下载列表中，另有自己的命令 */
  readonly noDownload?: boolean;
  /** 本页自己的命令，在「复制标题」之前单独一组 */
  readonly extra?: readonly TrackMenuItem[];
  /** 作用对象已经不是页面上的那一首时答 false，菜单随即关闭 */
  readonly isCurrent?: () => boolean;
}

/**
 * 在线曲目的右键菜单：沿用曲目菜单的播放、下一首播放、加入队列与「转到专辑 / 转到艺人」（去在线的专辑页与艺人页），
 * 另加复制标题。只点了一个带画面的视频时，还有「播放并打开视频」；只点了一首带 MV 的曲目时，还有「播放 MV」。
 * 在线曲目不在媒体库里，没有宿主的命令树，也不出发送与评分
 */
export function OnlineTrackMenu({
  menu,
  onClose,
  onPlay,
  onQueued,
  onFailed,
  favoritePlace,
  library = false,
  noDownload = false,
  extra,
  isCurrent,
}: OnlineTrackMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const playNextBlocked = useAtomValueRawSync(playNextBlockedAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const player = useService(onlinePlayKey);
  const favoriteMenu = useFavoriteMenu();
  const history = useService(historyKey);
  const picked = menu?.tracks ?? [];
  const single = picked.length === 1 ? picked[0] : undefined;
  const station = useCreateStation(single ? onlineSeed(single) : null);
  // 多首时不出「转到」：菜单不知道点的是哪一首
  const goTo = useLinkedGoTo(
    useMemo(() => (single ? musicTrackLinks(single, library) : null), [single, library]),
    undefined,
    'trackMenu.noAlbumPage',
  );
  const noop = () => {};
  const downloadMenu = useDownloadMenu();
  const targets = picked.map((track) => ({ ref: track.ref, item: track }));
  const favoriteEntries = favoriteMenu('track', targets, favoritePlace);
  const videoEntries: ContextMenuEntry[] = single?.video
    ? [
        {
          kind: 'command',
          id: 'play-video',
          label: t('online.playVideo'),
          icon: <Video16Regular />,
          onSelect: () => {
            onPlay([single]);
            history.navigate({ id: 'video' }, 'drill');
          },
        },
      ]
    : [];
  const playMv = usePlayMv(onFailed);
  const findElsewhere = useFindElsewhere();
  const items = trackMenuEntries(
    arrangeTrackMenu({
      play: ['play', 'play-next', 'enqueue', ...videoEntries, 'play-mv', 'create-station'],
      keep: [...favoriteEntries, ...(noDownload ? [] : downloadMenu(targets))],
      goTo: [...GO_TO_ITEMS, ...findElsewhere(single)],
      page: extra,
      info: [
        {
          kind: 'command',
          id: 'copy-title',
          label: t('online.copyTitle'),
          icon: <Copy16Regular />,
          onSelect: () =>
            void settle(() => fb.clipboard.write(picked.map((track) => track.title).join('\n'))),
        },
      ],
    }),
    {
      t,
      usable: picked.length > 0,
      multiple: picked.length > 1,
      playNextBlocked,
      targets: [],
      sendToMore: () => undefined,
      handlers: {
        play: () => onPlay(picked),
        next: () => void player.queue(picked, true).then(onQueued),
        enqueue: () => void player.queue(picked, false).then(onQueued),
        sendTo: noop,
        sendToNew: noop,
      },
      goTo,
      rating: null,
      properties: null,
      more: [],
      station,
      playMv: single?.mv ? () => playMv(single) : null,
    },
  );
  return (
    <ContextMenu
      at={menu?.at ?? null}
      {...(isCurrent ? { isCurrent } : {})}
      targetKey={JSON.stringify(picked.map((track) => track.ref.id))}
      title={
        single
          ? single.title
          : t(plural(picked.length, 'album.menuTracksOne', 'album.menuTracks'), {
              count: picked.length,
            })
      }
      subtitle={single ? artistNames(single) : undefined}
      surfaceAttributes={{ 'data-online-menu': true }}
      modal={menu?.modal}
      items={items}
      backLabel={t('context.back')}
      surfaceMotion={MENU_SURFACE_MOTION}
      onClose={onClose}
    />
  );
}
