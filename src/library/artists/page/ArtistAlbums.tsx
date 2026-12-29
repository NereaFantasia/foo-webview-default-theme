import { Button, Spinner } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { albumKeyOf, albumYearOf } from '../../../host/libraryContract.ts';
import type { MessageKey } from '../../../i18n/en.ts';
import { translateAtom } from '../../../i18n/locale.ts';
import { PageNotice } from '../../../kit/PageNotice.tsx';
import { SortMenu } from '../../../kit/SortMenu.tsx';
import { useService } from '../../../kit/useService.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { AlbumColorTheme } from '../../AlbumColorTheme.tsx';
import { AlbumMenu } from '../../AlbumMenu.tsx';
import { albumsKey } from '../../albumServices.ts';
import { AlbumTileArt } from '../../cover-tile/AlbumTileArt.tsx';
import { CoverGrid, STANDARD_GRID_SHAPE } from '../../cover-tile/CoverGrid.tsx';
import { ObjectTile } from '../../cover-tile/ObjectTile.tsx';
import { orderAlbums, type AlbumOrderField } from '../albumOrder.ts';
import { useArtists } from '../artistsContext.ts';
import styles from './ArtistAlbums.module.css';

const ORDER_FIELDS: readonly AlbumOrderField[] = ['year', 'name'];
const ORDER_LABELS: Readonly<Record<AlbumOrderField, MessageKey>> = {
  year: 'albumList.fieldYear',
  name: 'albumList.fieldName',
};

/** 详情加载中或加载失败状态提示，在专辑与参与作品分段之外统一展示一次 */
export function ArtistAlbumsStatus() {
  const services = useArtists();
  const state = useAtomValueRawSync(services.detail.state);
  const t = useAtomValueRawSync(translateAtom);
  const loading = state.status === 'loading' || state.status === 'idle';
  const problem = state.refreshFailed
    ? 'artists.refreshFailed'
    : state.partial
      ? 'artists.partial'
      : state.guestPending
        ? 'artists.guestPending'
        : state.status === 'failed'
          ? 'artists.failed'
          : null;
  return (
    <>
      {loading && <Spinner size="small" aria-label={t('artists.loading')} />}
      {problem && (
        <PageNotice
          intent={problem === 'artists.failed' ? 'error' : 'warning'}
          action={{ label: t('artists.retry'), run: services.retry }}
        >
          {t(problem)}
        </PageNotice>
      )}
    </>
  );
}

/**
 * 艺人个人专辑或参与作品分段列表：复用专辑墙图块，次序取艺人偏好，缺省按发行年份降序
 *
 * 悬停显示播放与更多操作，右键弹出专辑菜单；超出预览行数时支持原地展开全部内容
 */
export function ArtistAlbums({ section }: { readonly section: 'own' | 'guest' }) {
  const services = useArtists();
  const albums = useService(albumsKey);
  const controls = useViewControlStyles();
  const state = useAtomValueRawSync(services.detail.state);
  const prefs = useAtomValueRawSync(services.prefs.state);
  const t = useAtomValueRawSync(translateAtom);
  const [menuAt, setMenuAt] = useState<TablePoint | null>(null);
  const [expanded, setExpanded] = useState(false);
  const groups = orderAlbums(
    state.detail?.[section] ?? [],
    (group) => group.album,
    prefs.albumSort,
    prefs.albumDescending,
  );
  if (!groups.length) return null;
  // 参与作品排在个人专辑之后时只预览一行；没有个人专辑时它是页面上唯一的专辑段，同样预览两行
  const previewRows = section === 'guest' && state.detail?.own.length ? 1 : 2;
  const title = t(`artists.${section}`);
  const orderGroups = [
    { options: ORDER_FIELDS.map((value) => ({ value, label: t(ORDER_LABELS[value]) })) },
  ];
  return (
    <section aria-label={title} data-artist-albums={section}>
      <CoverGrid
        shape={STANDARD_GRID_SHAPE}
        items={groups}
        keyOf={(group) => albumKeyOf(group.album)}
        label={title}
        {...(expanded ? {} : { previewRows })}
        header={({ overflow }) => (
          <div className={styles.head}>
            <h2 className={styles.heading}>{title}</h2>
            <div className={styles.tools}>
              <SortMenu
                buttonAttributes={{ 'data-artist-album-sort': section }}
                groups={orderGroups}
                field={prefs.albumSort}
                descending={prefs.albumDescending}
                onField={(albumSort) =>
                  services.prefs.update({ albumSort, albumDescending: albumSort === 'year' })
                }
                onDescending={(albumDescending) => services.prefs.update({ albumDescending })}
              />
              {(overflow || expanded) && (
                <Button
                  appearance="transparent"
                  size="small"
                  className={controls.plain}
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded
                    ? t('artists.showLess')
                    : t('artists.showAll', { count: groups.length })}
                </Button>
              )}
            </div>
          </div>
        )}
        render={({ album }) => (
          <ObjectTile
            art={<AlbumTileArt album={album} />}
            title={album.name}
            detail={albumYearOf(album)}
            dataset={{ 'data-artist-album': albumKeyOf(album) }}
            keysTheme={(keys) => <AlbumColorTheme album={album}>{keys}</AlbumColorTheme>}
            onOpen={() => services.openAlbum(album)}
            onPlay={() => void albums.actions.play(album)}
            onMenu={(at) => {
              void albums.menu.prepare([album]);
              setMenuAt(at);
            }}
          />
        )}
      />
      <AlbumMenu at={menuAt} onClose={() => setMenuAt(null)} />
    </section>
  );
}
