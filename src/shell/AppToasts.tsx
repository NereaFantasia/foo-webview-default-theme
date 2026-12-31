import { makeStyles, Toaster, tokens, useId, useToastController } from '@fluentui/react-components';
import { useAtomValueRawSync, useSetAtom } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom, type PluralPick } from '../i18n/plural.ts';
import type { Translate } from '../i18n/translate.ts';
import { historyKey } from '../nav/navHistory.ts';
import { reasonKey } from '../track/download/reasons.ts';
import { downloadsKey, type DownloadNotice } from '../track/download/service.ts';
import { playlistsAtom } from '../playback/playlists.ts';
import { dropNoticeAtom, dropsKey } from '../track/drop/drops.ts';
import { UNDO_OFFER_MS, undoOfferAtom } from '../track/playlistUndo.ts';
import { playbackFailureAtom } from '../playback/playerAtoms.ts';
import {
  nowPlayingMenuFailureAtom,
  nowPlayingMenuKey,
} from '../playback/now-playing/nowPlayingMenu.ts';
import { ratingsNoticeAtom, ratingsKey } from '../track/trackRatings.ts';
import { NoticeCard, type NoticeCardProps } from '../kit/NoticeCard.tsx';
import type { NoticeIntent } from '../kit/NoticeIcon.tsx';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import { useService } from '../kit/useService.ts';
import { STEADY_REST, STEADY_SCALE } from '../motion/steadyText.ts';
import { CURVE, durationVar } from '../motion/timing.ts';
import { fadeOnToast } from '../motion/toastFade.ts';
import { roleVar } from '../theme/roles.ts';
import { playbackKey } from '../playback/playbackContract.ts';
import {
  failureReason,
  failureReasonKey,
  onlineFailuresKey,
  onlineSkipAtom,
} from '../playback/onlineFailures.ts';
import { onlineRefusedAtom } from '../playback/onlineLaunch.ts';
import { onlineKey, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { accountFavoritesKey } from '../playback/accountFavorites.ts';
import { appleMusicKey } from '../playback/appleMusic.ts';
import { favoriteFailureKey, onlineFavoritesKey } from '../playback/onlineFavorites.ts';
import { audioStreamsKey } from '../playback/audioStreams.ts';
import { onlineRadioKey, radioNoticeText } from '../playback/onlineRadio.ts';
import { LYRICS_ARCHIVE_LIMIT, lyricsArchiveKey } from '../lyrics/lyricsArchive.ts';

/** 提示上的那一个动作；关闭键总在 */
interface NoticeAction {
  readonly label: string;
  run(): void;
}

/** 通知离窗口右边与下边的距离；播放栏在底部时离它的上沿，CSS 像素 */
const TOAST_INSET = { side: 20, bottom: 16, bar: 12 } as const;

const useStyles = makeStyles({
  toaster: { width: `min(360px, calc(100vw - 2 * ${TOAST_INSET.side}px))` },
  // 外层收到与通知同宽：它接指针，比通知宽的部分会挡住下面的内容
  holder: {
    width: 'fit-content',
    maxWidth: '100%',
    marginLeft: 'auto',
    borderRadius: roleVar('radius-overlay'),
  },
  toast: {
    animationName: {
      from: { transform: `translateX(${tokens.spacingHorizontalXXL}) scale(${STEADY_SCALE})` },
      to: { transform: STEADY_REST },
    },
    animationDuration: durationVar('normal'),
    animationTimingFunction: CURVE.decelerateMid.css,
  },
});

/** 窗口底部的播放栏连同它下面的空隙占去的高度；播放栏不在底部或没有显示时是 0 */
function bottomBarHeight(): number {
  const bar = document.querySelector('[data-player-bar], [data-player-capsule]');
  const box = bar?.getBoundingClientRect();
  return box && box.height > 0 ? Math.max(0, window.innerHeight - box.top) : 0;
}

/** 下载通知的那句话 */
function downloadNoticeText(t: Translate, plural: PluralPick, notice: DownloadNotice): string {
  if (notice.kind === 'held')
    return t(plural(notice.count, 'download.heldOne', 'download.held'), { count: notice.count });
  const { done, failed, kept, single } = notice;
  if (single)
    return t('download.single', { title: single.track.title, reason: t(reasonKey(single.reason)) });
  if (!done && !failed)
    return t(plural(kept, 'download.keptOne', 'download.kept'), { count: kept });
  let text: string;
  if (!failed) text = t(plural(done, 'download.doneOne', 'download.done'), { count: done });
  else if (done) text = t('download.partial', { done, failed });
  else text = t(plural(failed, 'download.noneOne', 'download.none'), { count: failed });
  return kept
    ? t(plural(kept, 'download.withKeptOne', 'download.withKept'), { text, count: kept })
    : text;
}

/** 下载通知的样式：有失败的是错误，都没有更高音质的只是告知 */
function downloadNoticeIntent(notice: DownloadNotice | null): NoticeIntent {
  if (notice?.kind !== 'ended') return 'success';
  if (notice.failed) return 'error';
  return notice.done ? 'success' : 'info';
}

/** 最近一次出通知时量到的 `bottomBarHeight` */
const barAtom = atom(0);

/** 一条通知：从右侧滑入，淡入淡出改在自己身上播，背景模糊才一直生效 */
function ToastCard(props: Omit<NoticeCardProps, 'ref' | 'className'>) {
  const classes = useStyles();
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (card.current) fadeOnToast(card.current);
  }, []);
  return <NoticeCard ref={card} className={classes.toast} {...props} />;
}

/**
 * 一种提示跟着一个状态走：`message` 有了就出，清掉（下一次写入、重试、关掉）就收；自己到时收起或被点掉时
 * 调 `onDismissed` 把状态也清掉，两边不会一个收着一个还挂着。同一句话再来一次也要重新出一条，按次数编号
 */
function useNoticeToast(
  toasterId: string,
  kind: string,
  message: string | null,
  onDismissed: () => void,
  action?: NoticeAction,
  intent: NoticeIntent = 'error',
): void {
  const classes = useStyles();
  const { dispatchToast, dismissToast } = useToastController(toasterId);
  const setBar = useSetAtom(barAtom);
  const count = useRef(0);
  const shown = useRef<string | null>(null);
  const latest = useRef({ onDismissed, action });
  useLayoutEffect(() => {
    latest.current = { onDismissed, action };
  });
  const actionLabel = action?.label ?? null;

  useEffect(() => {
    if (shown.current) dismissToast(shown.current);
    shown.current = null;
    if (!message) return;
    count.current += 1;
    const toastId = `${kind}-notice-${count.current}`;
    shown.current = toastId;
    setBar(bottomBarHeight());
    dispatchToast(
      <ToastCard
        intent={intent}
        textId={`${toastId}-text`}
        action={
          actionLabel === null
            ? undefined
            : { label: actionLabel, run: () => latest.current.action?.run() }
        }
        data-app-toast={kind}
      >
        {message}
      </ToastCard>,
      {
        toastId,
        intent,
        root: { className: classes.holder, 'aria-labelledby': `${toastId}-text` },
        onStatusChange: (_, data) => {
          if (data.status !== 'dismissed' || shown.current !== toastId) return;
          shown.current = null;
          latest.current.onDismissed();
        },
      },
    );
  }, [kind, message, actionLabel, intent, classes.holder, dispatchToast, dismissToast, setBar]);
}

/**
 * 全应用共用的轻提示，挂在窗口右下角，播放栏在底部时让到它上方：写评分失败（评分可以在任何一张表里写，不属于哪一页）、收藏的写入失败、切换音频流失败，与播放的读取、
 * 命令失败（播放栏有三种形态，提示不跟着哪一种走）。读取失败带「重试」，只重新读、不重放命令
 * 在线曲目打不开、fb2k 已跳到下一首时说明曲名与原因，不给重试
 * 移除播放列表里的曲目、「发送到」已有的播放列表、拖进来的文件与曲目加好之后，各给一条带「撤销」的提示
 * 各页停留几秒就收起的提示也在这里出，见 `briefNoticeAtom`
 * 默认歌词存满、这一首没能设为默认时说明上限与清除的位置
 */
export function AppToasts() {
  const t = useAtomValueRawSync(translateAtom);
  const notice = useAtomValueRawSync(ratingsNoticeAtom);
  const failure = useAtomValueRawSync(playbackFailureAtom);
  const menuFailure = useAtomValueRawSync(nowPlayingMenuFailureAtom);
  const ratings = useService(ratingsKey);
  const playback = useService(playbackKey);
  const nowPlayingMenu = useService(nowPlayingMenuKey);
  const skip = useAtomValueRawSync(onlineSkipAtom);
  const onlineTracks = useAtomValueRawSync(onlineTracksAtom);
  const onlineFailures = useService(onlineFailuresKey);
  const refused = useAtomValueRawSync(onlineRefusedAtom);
  const setRefused = useSetAtom(onlineRefusedAtom);
  const favorites = useService(onlineFavoritesKey);
  const favoriteFailure = useAtomValueRawSync(favorites.notice);
  const accountFavorites = useService(accountFavoritesKey);
  const accountFailure = useAtomValueRawSync(accountFavorites.notice);
  const appleLibrary = useService(appleMusicKey).library;
  const appleLibraryFailed = useAtomValueRawSync(appleLibrary.failed);
  const audioStreams = useService(audioStreamsKey);
  const audioStreamNotice = useAtomValueRawSync(audioStreams.notice);
  const radio = useService(onlineRadioKey);
  const radioNotice = useAtomValueRawSync(radio.notice);
  const lyricsArchive = useService(lyricsArchiveKey);
  const lyricsArchiveFull = useAtomValueRawSync(lyricsArchive.full);
  const toasterId = useId('app-toasts');
  const classes = useStyles();
  const bar = useAtomValueRawSync(barAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const downloads = useService(downloadsKey);
  const downloaded = useAtomValueRawSync(downloads.notice);
  const history = useService(historyKey);
  const offer = useAtomValueRawSync(undoOfferAtom);
  const lists = useAtomValueRawSync(playlistsAtom);
  const listName = lists.items.find((item) => item.guid === offer?.guid)?.name;
  const brief = useAtomValueRawSync(briefNoticeAtom);
  const setBrief = useSetAtom(briefNoticeAtom);
  const drops = useService(dropsKey);
  const dropNotice = useAtomValueRawSync(dropNoticeAtom);
  const queuedText = (count: number) =>
    t(plural(count, 'drop.queuedOne', 'drop.queued'), { count });
  let undoText: string | null = null;
  if (offer?.kind === 'queued') undoText = queuedText(offer.count);
  else if (offer?.kind === 'removed') {
    const { count } = offer;
    undoText = t(plural(count, 'playlistPage.removedOne', 'playlistPage.removed'), { count });
  } else if (offer && listName !== undefined) {
    const { count } = offer;
    undoText = t(
      offer.kind === 'sent'
        ? plural(count, 'album.sentOne', 'album.sent')
        : plural(count, 'drop.addedOne', 'drop.added'),
      { count, name: listName },
    );
  }

  useNoticeToast(toasterId, 'rating', notice ? t(notice) : null, () => ratings.dismissNotice());
  useNoticeToast(
    toasterId,
    'download',
    downloaded ? downloadNoticeText(t, plural, downloaded) : null,
    () => downloads.dismissNotice(),
    { label: t('download.show'), run: () => history.navigate({ id: 'downloads' }) },
    downloadNoticeIntent(downloaded),
  );
  useNoticeToast(
    toasterId,
    'favorites',
    favoriteFailure ? t(favoriteFailureKey(favoriteFailure)) : null,
    () => favorites.clearNotice(),
  );
  useNoticeToast(
    toasterId,
    'account-favorites',
    accountFailure ? t(favoriteFailureKey(accountFailure)) : null,
    () => accountFavorites.clearNotice(),
  );
  useNoticeToast(
    toasterId,
    'apple-library',
    appleLibraryFailed ? t('appleLibrary.failed') : null,
    () => appleLibrary.clearFailure(),
  );
  useNoticeToast(
    toasterId,
    'audio-stream',
    audioStreamNotice
      ? t(audioStreamNotice === 'unsupported' ? 'audioStream.unsupported' : 'audioStream.failed')
      : null,
    () => audioStreams.clearNotice(),
  );
  useNoticeToast(
    toasterId,
    'lyrics-archive-full',
    lyricsArchiveFull
      ? t('lyrics.archiveFull', { size: LYRICS_ARCHIVE_LIMIT / 1024 / 1024 })
      : null,
    () => lyricsArchive.dismissFull(),
  );
  useNoticeToast(toasterId, 'radio', radioNotice && radioNoticeText(t, radioNotice), () =>
    radio.dismissNotice(),
  );
  useNoticeToast(toasterId, 'player-menu', menuFailure ? t('album.commandFailed') : null, () =>
    nowPlayingMenu.dismissFailure(),
  );
  useNoticeToast(
    toasterId,
    'playback',
    failure === 'read'
      ? t('toast.playbackReadFailed')
      : failure === 'command'
        ? t('toast.playbackCommandFailed')
        : null,
    () => playback.dismissFailure(),
    failure === 'read' ? { label: t('toast.retry'), run: () => playback.retry() } : undefined,
  );

  useNoticeToast(
    toasterId,
    'online-skip',
    skip
      ? (() => {
          if (skip.stopped)
            return t(
              skip.code === 'authentication' ? 'online.stoppedAuth' : 'online.stoppedFailures',
            );
          const reason = failureReason(t, skip);
          const title = onlineTracks.get(onlineKey(skip.ref))?.title;
          // 平台给的 ID 不是曲名；查不到展示信息时改用不带标题的文案，不把 ID 当曲名给用户看
          return title
            ? t('online.skipped', { title, reason })
            : t('online.skippedUnknown', { reason });
        })()
      : null,
    () => onlineFailures.dismissSkip(),
  );

  useNoticeToast(
    toasterId,
    'online-refused',
    refused
      ? (() => {
          const reason = failureReason(t, refused);
          const title = onlineTracks.get(onlineKey(refused.ref))?.title;
          if (failureReasonKey(refused.code) === 'online.reason.other') return reason;
          return title
            ? t('toast.onlineRefused', { title, reason })
            : t('toast.onlineRefusedUnknown', { reason });
        })()
      : null,
    () => setRefused(null),
  );

  useNoticeToast(
    toasterId,
    'undo-sent',
    undoText,
    () => offer?.dismiss(),
    offer ? { label: t('album.undo'), run: () => void offer.undo() } : undefined,
    'success',
  );
  useNoticeToast(
    toasterId,
    'brief',
    brief && t(brief.text, brief.params),
    () => setBrief(null),
    brief?.action && { label: t(brief.action.label), run: brief.action.run },
    brief?.intent ?? 'info',
  );
  useNoticeToast(
    toasterId,
    'drop',
    dropNotice &&
      (dropNotice.kind === 'queued' ? queuedText(dropNotice.count) : t(dropNotice.message)),
    () => drops.dismissNotice(),
    undefined,
    dropNotice?.kind === 'queued' ? 'success' : 'error',
  );

  return (
    <Toaster
      toasterId={toasterId}
      position="bottom-end"
      className={classes.toaster}
      timeout={UNDO_OFFER_MS}
      pauseOnHover
      offset={{
        horizontal: TOAST_INSET.side,
        vertical: bar > 0 ? bar + TOAST_INSET.bar : TOAST_INSET.bottom,
      }}
    />
  );
}
