import { Button, Spinner } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { albumsAtom } from '../albums.ts';
import type { SearchResultsService } from './searchResults.ts';
import type { SearchCategory } from './searchServices.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './SearchFeedback.module.css';

export function SearchFeedback({
  results,
  category = 'all',
  onSearchOnline,
}: {
  readonly results: SearchResultsService;
  /** 下面列的是哪一类：这一类没有命中就写明，别的类有命中也一样 */
  readonly category?: SearchCategory;
  /** 媒体库没有匹配时给一个切到在线音乐范围的键；不给就不出 */
  onSearchOnline?(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const state = useAtomValueRawSync(results.state);
  const albums = useAtomValueRawSync(results.albums);
  const artists = useAtomValueRawSync(results.artists);
  const catalog = useAtomValueRawSync(albumsAtom);
  if (!state.text) return null;
  const found = {
    all: (state.total ?? 0) + albums.length + artists.length,
    artists: artists.length,
    albums: albums.length,
    tracks: state.total ?? 0,
  }[category];
  const retry = (
    <Button className={viewControls.field} size="small" onClick={() => results.retry()}>
      {t('album.retry')}
    </Button>
  );
  return (
    <div className={styles.root} aria-live="polite">
      {state.status === 'loading' && <Spinner size="tiny" label={t('album.loading')} />}
      {state.status === 'unavailable' && (
        <div>
          {t('host.unavailable')} {retry}
        </div>
      )}
      {state.status === 'disabled' && <div>{t('album.disabledTitle')}</div>}
      {state.status === 'failed' && (
        <div role="status">
          {t('search.trackFailed')} {retry}
        </div>
      )}
      {catalog.status === 'failed' && (
        <div role="status">
          {t('search.albumFailed')} {retry}
        </div>
      )}
      {catalog.truncated && <div>{t('search.limited', { count: catalog.albums.length })}</div>}
      {state.status === 'ready' && catalog.status === 'ready' && found === 0 && (
        <div className={onSearchOnline ? styles.empty : undefined}>
          {t(state.libraryEmpty ? 'album.empty' : 'search.noMatch')}
          {onSearchOnline && (
            <Button className={viewControls.field} onClick={onSearchOnline}>
              {t('online.searchOnline')}
            </Button>
          )}
        </div>
      )}
      {state.moreFailed && <div role="status">{t('search.moreFailed')}</div>}
      {state.limited && <div>{t('search.limited', { count: state.tracks.length })}</div>}
    </div>
  );
}
