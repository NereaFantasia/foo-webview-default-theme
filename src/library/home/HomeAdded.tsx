import { makeStyles, tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { albumKeyOf, type Album } from '../../host/libraryContract.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { historyKey } from '../../nav/navHistory.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { HomeAlbumCard } from './HomeAlbumCard.tsx';
import { useHomeServices } from './homeContext.ts';
import { homeAgo } from './homeModel.ts';
import { HomeRail, TILE_SHAPE, TILE_VARS } from './HomeRail.tsx';
import { HomeRow } from './HomeRow.tsx';
import { SkeletonRail, TileSkeleton } from './HomeSkeleton.tsx';

const useStyles = makeStyles({ notice: { marginBottom: tokens.spacingVerticalM } });

/**
 * 最近添加的专辑，艺人行右端写多久前添加。读不到时留一条可重试的提示；没有可靠的添加时间或还没有专辑时
 * 整行不出
 */
export function HomeAdded({
  rowWidth,
  now,
  onMenu,
  menuOwner,
}: {
  readonly rowWidth: number;
  /** 算「多久前添加」用的当前时刻，Unix 毫秒 */
  readonly now: number;
  readonly onMenu: (album: Album, at: TablePoint, owner: string) => void;
  readonly menuOwner: Atom<string | undefined>;
}) {
  const classes = useStyles();
  const home = useHomeServices();
  const history = useService(historyKey);
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const recent = useAtomValueRawSync(home.recent.state);
  const added = useAtomValueRawSync(home.recent.albums);
  const failed = recent.status === 'failed' || recent.status === 'unavailable';
  const loading = (recent.status === 'idle' || recent.status === 'loading') && !added.length;
  if (!failed && !loading && !added.length) return null;
  return (
    <HomeRow
      section="added"
      title={t('home.added')}
      onOpen={() => history.navigate({ id: 'recent' })}
      loading={loading}
    >
      {failed && (
        <PageNotice
          className={classes.notice}
          intent="error"
          action={{ label: t('album.retry'), run: () => void home.recent.refresh() }}
        >
          {t('home.addedFailed')}
        </PageNotice>
      )}
      {loading ? (
        <SkeletonRail
          id="added"
          label={t('home.added')}
          rowWidth={rowWidth}
          shape={TILE_SHAPE}
          items={TILE_SHAPE.per + 1}
        >
          <TileSkeleton />
        </SkeletonRail>
      ) : (
        <HomeRail
          id="added"
          label={t('home.added')}
          rowWidth={rowWidth}
          shape={TILE_SHAPE}
          items={added}
          keyOf={(entry) => albumKeyOf(entry.album)}
          render={({ album, added: at }) => (
            <div style={TILE_VARS}>
              <HomeAlbumCard
                album={album}
                aside={homeAgo(at, now, locale)}
                onMenu={onMenu}
                menuOwner={menuOwner}
              />
            </div>
          )}
        />
      )}
    </HomeRow>
  );
}
