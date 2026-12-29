import { makeStyles, tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { albumsAtom } from '../albums.ts';
import { artistCreditsAtom } from './artistCredits.ts';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { playStatsAtom } from '../playStats.ts';
import { albumPatternsAtom, PATTERN_KINDS } from '../albumPatterns.ts';
import { patternsInUseAtom } from './albumBrowse.ts';
import { isStatsField, needsAlbumTracks } from '../album-list/listSort.ts';
import { albumListKey, listStatsShownAtom } from '../album-list/albumList.ts';
import { browserPrefsAtom, wallSortAtom } from './browserPrefs.ts';
import { useService } from '../../kit/useService.ts';
import { trackActionsKey, trackActionsNoticeAtom } from '../../track/trackActions.ts';
import { albumsKey } from '../albumServices.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';

const useStyles = makeStyles({
  bar: { margin: `0 ${tokens.spacingHorizontalXXL} ${tokens.spacingVerticalS}` },
});

/**
 * 页头下的横幅：专辑清单读失败（手上的旧清单照旧显示）、艺术家档的署名表读失败，各带重试；
 * 进详情页没进成、起播与菜单命令的失败或「上一个还没做完」可以关掉
 */
export function AlbumNotices() {
  const t = useAtomValueRawSync(translateAtom);
  const list = useAtomValueRawSync(albumsAtom);
  const credits = useAtomValueRawSync(artistCreditsAtom);
  const { dimension, form } = useAtomValueRawSync(browserPrefsAtom);
  const { sort } = useAtomValueRawSync(wallSortAtom);
  const tracks = useAtomValueRawSync(libraryTracksAtom);
  const albumList = useService(albumListKey);
  const listStatsShown = useAtomValueRawSync(listStatsShownAtom);
  const stats = useAtomValueRawSync(playStatsAtom);
  const patterns = useAtomValueRawSync(albumPatternsAtom);
  const patternsInUse = useAtomValueRawSync(patternsInUseAtom);
  const statsShown = form === 'wall' ? isStatsField(sort.field) : listStatsShown;
  const notice = useAtomValueRawSync(trackActionsNoticeAtom);
  const objects = useService(objectOpenerKey);
  const detailNotice = useAtomValueRawSync(objects.notice);
  const albums = useService(albumsKey);
  const trackActions = useService(trackActionsKey);
  const classes = useStyles();
  const retry = (run: () => void, disabled?: boolean) => ({
    label: t('album.retry'),
    run,
    disabled,
  });
  const retryList = retry(() => void albums.browse.retry());
  return (
    <>
      {list.status === 'failed' && (
        <PageNotice
          className={classes.bar}
          intent="error"
          action={retryList}
          data-album-notice="read"
        >
          {t('album.readFailed')}
        </PageNotice>
      )}
      {statsShown && (stats.probeFailed || stats.readFailed) && (
        <PageNotice
          className={classes.bar}
          intent="error"
          action={retry(() => {
            if (stats.probeFailed) void albumList.stats.probe();
            else if (tracks.status === 'ready')
              void albumList.stats.fetch([...tracks.byHandle.values()], tracks.generation);
            else void albumList.tracks.retry();
          }, stats.loading)}
          data-album-notice="stats"
        >
          {t(
            stats.probeFailed
              ? 'query.statsProbeFailed'
              : stats.generation === tracks.generation && stats.byHandle?.size
                ? 'query.statsPartial'
                : 'query.statsReadFailed',
          )}
        </PageNotice>
      )}
      {form === 'wall' && needsAlbumTracks(sort.field) && tracks.status === 'failed' && (
        <PageNotice
          className={classes.bar}
          intent="error"
          action={retry(() => void albumList.tracks.retry())}
        >
          {t('albumDetail.readFailed')}
        </PageNotice>
      )}
      {PATTERN_KINDS.some((kind) => patternsInUse[kind] && patterns[kind].status === 'failed') && (
        <PageNotice
          className={classes.bar}
          intent="error"
          action={retry(() => void albumList.patterns.retry())}
          data-album-notice="pattern"
        >
          {t('album.patternFailed')}
        </PageNotice>
      )}
      {dimension === 'artist' && credits.status === 'failed' && (
        <PageNotice
          className={classes.bar}
          intent="error"
          action={retryList}
          data-album-notice="credits"
        >
          {t('album.creditsFailed')}
        </PageNotice>
      )}
      {detailNotice && (
        <PageNotice
          className={classes.bar}
          intent="warning"
          onDismiss={objects.dismissNotice}
          data-album-notice="detail"
        >
          {t(detailNotice)}
        </PageNotice>
      )}
      {notice && (
        <PageNotice
          className={classes.bar}
          intent="warning"
          onDismiss={trackActions.dismissNotice}
          data-album-notice="action"
        >
          {t(notice)}
        </PageNotice>
      )}
    </>
  );
}
