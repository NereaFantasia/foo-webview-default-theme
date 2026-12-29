import { useAtomValueRawSync } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { songsActionsNoticeAtom } from './songsActions.ts';
import styles from './SongsPage.module.css';
import type { SongsPageModel } from './useSongsPage.ts';
import { useService } from '../../kit/useService.ts';
import { trackActionsKey, trackActionsNoticeAtom } from '../../track/trackActions.ts';
import { songsKey } from './songsServices.ts';
import { albumListKey } from '../album-list/albumList.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';

/** 读取失败带「重试」；命令没办成可关闭 */
function Notice({
  kind,
  text,
  retry,
  onDismiss,
}: {
  readonly kind: string;
  readonly text: MessageKey;
  readonly retry?: () => void;
  readonly onDismiss?: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <PageNotice
      className={styles.notice}
      intent={retry ? 'error' : 'warning'}
      action={retry && { label: t('album.retry'), run: retry }}
      onDismiss={onDismiss}
      data-songs-notice={kind}
    >
      {t(text)}
    </PageNotice>
  );
}

/**
 * 表格上方的横幅：整库曲目、歌曲页的顺序或显示中的播放统计读取失败（带重试，手上的旧结果照旧显示），
 * 起播与成批命令没办成（可关）
 */
export function SongsNotices({ model }: { readonly model: SongsPageModel }) {
  const songs = useService(songsKey);
  const albumList = useService(albumListKey);
  const trackActions = useService(trackActionsKey);
  const objects = useService(objectOpenerKey);
  const notice = useAtomValueRawSync(songsActionsNoticeAtom);
  const menuNotice = useAtomValueRawSync(trackActionsNoticeAtom);
  const detailNotice = useAtomValueRawSync(objects.notice);
  return (
    <>
      {model.library.status === 'failed' && (
        <Notice
          kind="library"
          text="songs.readFailed"
          retry={() => void albumList.tracks.retry()}
        />
      )}
      {model.rows.status === 'failed' && (
        <Notice kind="rows" text="songs.readFailed" retry={() => void songs.rows.retry()} />
      )}
      {model.stats.failed && (
        <Notice kind="stats" text={model.stats.failed} retry={model.stats.retry} />
      )}
      {notice && (
        <Notice kind="command" text={notice} onDismiss={() => songs.actions.dismissNotice()} />
      )}
      {menuNotice && (
        <Notice kind="menu" text={menuNotice} onDismiss={trackActions.dismissNotice} />
      )}
      {detailNotice && (
        <Notice kind="detail" text={detailNotice} onDismiss={objects.dismissNotice} />
      )}
    </>
  );
}
