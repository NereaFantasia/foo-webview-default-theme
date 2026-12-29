import { makeStyles, Skeleton, Title2, tokens } from '@fluentui/react-components';
import { CheckmarkCircle48Regular, MicRegular, Search48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { Bone, boneOrder } from '../../../kit/Bone.tsx';
import { EmptyState } from '../../../kit/EmptyState.tsx';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import { Metadata, MetadataItem } from '../../../kit/Metadata.tsx';
import { CoverGrid } from '../../cover-tile/CoverGrid.tsx';
import { ARTIST_GRID_SHAPE, ObjectTile } from '../../cover-tile/ObjectTile.tsx';
import { ArtistArt } from '../ArtistArt.tsx';
import { useArtists } from '../artistsContext.ts';
import { filterArtists } from '../artistCatalog.ts';
import type { ArtistRow } from '../artistIndex.ts';
import { ArtistListTools } from './ArtistListTools.tsx';
import styles from './ArtistWall.module.css';

/** 骨架的图块数：常见窗口一屏放得下，多出来的在滚动区里 */
const SKELETON_TILES = Array.from({ length: 30 }, (_, at) => at);

const useSkeletonStyles = makeStyles({
  tile: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    rowGap: tokens.spacingVerticalS,
  },
});

/** 艺人目录第一次读取时的占位：与艺人墙同一套网格几何，目录到了换成真图块时版式不跳 */
function ArtistWallSkeleton({ label }: { readonly label: string }) {
  const classes = useSkeletonStyles();
  return (
    <Skeleton aria-label={label}>
      <CoverGrid
        shape={ARTIST_GRID_SHAPE}
        items={SKELETON_TILES}
        keyOf={String}
        render={(at) => (
          <div className={classes.tile} style={boneOrder(at % 8)}>
            <Bone width="var(--tile-size)" height="var(--tile-size)" radius="50%" />
            <Bone width="60%" height="12px" />
          </div>
        )}
      />
    </Skeleton>
  );
}

export interface ArtistWallProps {
  readonly text: string;
  readonly tidy: boolean;
  /** 网格所在的外部滚动容器，条目较多时据此开启虚拟视口；挂载前为 null */
  readonly scroller: HTMLElement | null;
  onText(value: string): void;
  onTidy(value: boolean): void;
  onMenu(name: string, x: number, y: number): void;
}

/** 艺人封面墙：包含页头、筛选栏与圆形头像网格；点击头像跳转至艺人详情页 */
export function ArtistWall(props: ArtistWallProps) {
  const services = useArtists();
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const catalog = useAtomValueRawSync(services.catalog.state);
  const prefs = useAtomValueRawSync(services.prefs.state);
  const loading = !catalog.loaded && catalog.status !== 'failed';
  const rows = useMemo(
    () =>
      filterArtists(
        catalog.rows,
        props.text,
        prefs,
        locale,
        props.tidy ? catalog.issues : undefined,
      ),
    [catalog, props.text, props.tidy, prefs, locale],
  );
  const detailOf = (row: ArtistRow) => {
    const issue = catalog.issues.get(row.name)?.[0];
    if (props.tidy && issue)
      return issue.kind === 'duplicate'
        ? t('artists.duplicate', { name: issue.others[0] ?? '' })
        : t('artists.multiple');
    return t(plural(row.albumCount, 'album.countOne', 'album.count'), { count: row.albumCount });
  };
  return (
    <>
      <header className={styles.heading}>
        <Title2 as="h1">{t('artists.title')}</Title2>
        {!loading && (
          <Metadata>
            <MetadataItem icon={<MicRegular />} label={t('trackInfo.artist')}>
              {t('artists.total', { count: catalog.rows.length })}
            </MetadataItem>
          </Metadata>
        )}
      </header>
      <ArtistListTools
        text={props.text}
        tidy={props.tidy}
        onText={props.onText}
        onTidy={props.onTidy}
      />
      {loading ? (
        <ArtistWallSkeleton label={t('artists.loading')} />
      ) : (
        <CoverGrid
          shape={ARTIST_GRID_SHAPE}
          items={rows}
          keyOf={(row) => row.name}
          label={t('artists.title')}
          scroller={props.scroller}
          render={(row) => (
            <ObjectTile
              round
              art={<ArtistArt artist={row} />}
              title={row.name || t('artists.unknown')}
              detail={detailOf(row)}
              dataset={{ 'data-artist': row.name }}
              onOpen={() => services.places.open(row.name)}
              onMenu={(at) => props.onMenu(row.name, at.x, at.y)}
            />
          )}
        />
      )}
      {!loading && !rows.length && (
        <div className={styles.empty}>
          <EmptyState
            icon={props.tidy ? <CheckmarkCircle48Regular /> : <Search48Regular />}
            title={t(props.tidy ? 'artists.noIssues' : 'artists.noMatch')}
          />
        </div>
      )}
    </>
  );
}
