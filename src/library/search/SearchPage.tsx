import { Spinner } from '@fluentui/react-components';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefCallback } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { historyKey } from '../../nav/navHistory.ts';
import {
  readSearchSubject,
  SEARCH_CATEGORIES,
  searchSubject,
  type PageProps,
  type SearchRange,
} from '../../nav/places.ts';
import { musicSourcesAtom } from '../../playback/musicStatus.ts';
import { SEARCH_ONLINE } from '../../playback/searchOnlinePref.ts';
import type { MusicSearchKind } from '../../server/musicProtocol.ts';
import { ratingsKey } from '../../track/trackRatings.ts';
import { albumDetailKey } from '../album-detail/albumDetail.ts';
import { albumsAtom } from '../albums.ts';
import { LibraryResults } from './LibraryResults.tsx';
import { startSearchMenu, type SearchMenuService } from './menus/searchMenu.ts';
import {
  ONLINE_KIND_OF,
  searchableCategory,
  unavailableCategories,
} from './online/onlineCategories.ts';
import type { OnlineCategory, OnlineKindState, OnlineSearch } from './online/onlineSearch.ts';
import { OnlineResults, type OnlineResume } from './online/OnlineResults.tsx';
import { onlineSourcesKey } from './online/onlineSources.ts';
import { OnlineSection } from './online/OnlineSection.tsx';
import { SearchCategoryTabs } from './SearchCategoryTabs.tsx';
import { SearchHeader } from './SearchHeader.tsx';
import { SearchSourceMenu, type SearchSource } from './SearchSourceMenu.tsx';
import type { SearchResultsService } from './searchResults.ts';
import { searchKey, type SearchCategory } from './searchServices.ts';
import { startSearchTracks, type SearchTracksService } from './tracks/searchTracks.ts';
import styles from './SearchPage.module.css';

const LIBRARY_CATEGORIES = [
  'all',
  'artists',
  'albums',
  'tracks',
] as const satisfies readonly SearchCategory[];
const inLibrary = (category: OnlineCategory): category is SearchCategory =>
  LIBRARY_CATEGORIES.some((one) => one === category);

/**
 * 此刻看哪边的结果。没有在线来源时只有媒体库；「搜索时包含在线音乐」关着时不合看。
 * 歌单与 MV 只有在线平台有，历史记录里写着只看媒体库时也照在线的看
 */
function shownScope(
  asked: SearchRange,
  shared: boolean,
  sources: boolean,
  included: boolean,
): SearchRange {
  if (!sources) return 'library';
  if (asked === 'online') return 'online';
  if (!shared) return included ? 'all' : 'online';
  return included ? asked : 'library';
}

/** 平台有多少条：给了总数用总数，取完了用取到的条数，其余不知道，为 null */
function onlineCount(state: OnlineKindState<MusicSearchKind>): number | null {
  if (state.status !== 'ready') return null;
  return state.total ?? (state.cursor === null ? state.items.length : null);
}

/**
 * 搜索结果页。分类与范围写在地点的主体里：换一次记一条历史，后退先回到上一个页签；同一个查询词的各条记录
 * 沿用同一份页面与结果，滚动、选中、筛选这些现场按记录各存一份快照
 */
export function SearchPage({ place }: PageProps) {
  const t = useAtomValueRawSync(translateAtom);
  const search = useService(searchKey);
  const store = useStore();
  const albumDetail = useService(albumDetailKey);
  const ratings = useService(ratingsKey);
  const { text, category, scope } = readSearchSubject(place.subject ?? '');
  const [owned, setOwned] = useState<{
    text: string;
    results: SearchResultsService;
    menu: SearchMenuService;
    online: OnlineSearch;
    tracks: SearchTracksService;
  } | null>(null);
  useEffect(() => {
    const results = search.createResults();
    results.setText(text, true);
    const menu = startSearchMenu(store, results, {
      findAlbum: albumDetail.findAlbum,
      stamp: () => ratings.stamp(),
    });
    // 在线结果看到时才取；同一查询词的结果由搜索服务留着，回到这页不重搜
    const online = search.online(text);
    const tracks = startSearchTracks(store, text);
    setOwned({ text, results, menu, online, tracks });
    return () => {
      tracks.dispose();
      menu.dispose();
      results.dispose();
    };
  }, [search, text, store, albumDetail, ratings]);
  return owned?.text === text ? (
    <SearchPageContent
      text={text}
      asked={category}
      askedScope={scope}
      results={owned.results}
      menu={owned.menu}
      online={owned.online}
      tracks={owned.tracks}
    />
  ) : (
    <Spinner size="small" aria-label={t('album.loading')} />
  );
}

function SearchPageContent({
  text,
  asked,
  askedScope,
  results,
  menu,
  online,
  tracks,
}: {
  readonly text: string;
  /** 历史记录里的分类与范围；此刻显示不了时换成能显示的，不改记录 */
  readonly asked: OnlineCategory;
  readonly askedScope: SearchRange;
  readonly results: SearchResultsService;
  readonly menu: SearchMenuService;
  readonly online: OnlineSearch;
  readonly tracks: SearchTracksService;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const search = useService(searchKey);
  const history = useService(historyKey);
  const store = useStore();
  const request = useAtomValueRawSync(search.request);
  const sources = useAtomValueRawSync(musicSourcesAtom);
  const included = useAtomValueRawSync(SEARCH_ONLINE.atom) && sources;
  const platform = useAtomValueRawSync(online.platform);
  const searchable = useAtomValueRawSync(online.searchable);
  const onlineSources = useService(onlineSourcesKey);
  const sourceOptions = useAtomValueRawSync(onlineSources.options);
  const videoPlatform = useAtomValueRawSync(onlineSources.videos);
  const catalog = useAtomValueRawSync(albumsAtom);
  const state = useAtomValueRawSync(results.state);
  const albums = useAtomValueRawSync(results.albums);
  const artists = useAtomValueRawSync(results.artists);
  const kinds = {
    artist: useAtomValueRawSync(online.kinds.artist),
    album: useAtomValueRawSync(online.kinds.album),
    track: useAtomValueRawSync(online.kinds.track),
    playlist: useAtomValueRawSync(online.kinds.playlist),
    mv: useAtomValueRawSync(online.kinds.mv),
  };
  const scope = shownScope(askedScope, inLibrary(asked), sources, included);
  const category =
    scope === 'online'
      ? searchableCategory(searchable, asked)
      : inLibrary(asked) || (scope === 'all' && searchableCategory(searchable, asked) === asked)
        ? asked
        : 'all';
  // 合看时平台搜不了这一类，就只剩媒体库的，照只看媒体库排
  const merged = scope === 'all' && searchableCategory(searchable, category) === category;
  // 页签上写各类的个数，所以合看时停在哪一类都把能搜的几类取来
  useEffect(() => {
    if (scope === 'all') online.load(searchable);
  }, [online, scope, searchable, platform]);
  // 换 key 重挂在线结果，让它按进来时带的曲目定位
  const [onlineEntry, setOnlineEntry] = useState<{ readonly key: number; readonly focus?: string }>(
    { key: 0 },
  );
  // 只看媒体库时在线结果卸载，现场记在这里；从下拉进来的不沿用它
  const onlineResume = useRef<OnlineResume | null>(null);
  const go = useCallback(
    (next: OnlineCategory, nextScope: SearchRange) => {
      menu.close();
      history.navigate({
        id: 'search',
        subject: searchSubject({ text, category: next, scope: nextScope }),
      });
    },
    [history, menu, text],
  );
  const chooseCategory = (next: OnlineCategory) => {
    if (next !== category) go(next, scope);
  };
  const chooseSource = (source: SearchSource) => {
    if (source === 'all') go(category, 'all');
    else if (source === 'library') go(inLibrary(category) ? category : 'all', 'library');
    else {
      onlineSources.choose(source);
      if (scope !== 'online') go(category, 'online');
    }
  };
  const toLibrary = useCallback((next: SearchCategory) => go(next, 'library'), [go]);
  const toOnline = useCallback((next: OnlineCategory) => go(next, 'online'), [go]);
  // 取走后清掉，返回时不再生效
  useLayoutEffect(() => {
    if (request?.text !== text) return;
    store.set(search.request, null);
    onlineResume.current = null;
    setOnlineEntry((last) => ({ key: last.key + 1, focus: request.focus }));
  }, [request, text, store, search]);

  const known = catalog.status === 'ready' && !catalog.truncated;
  const libraryCounts: Readonly<Partial<Record<OnlineCategory, number | null>>> = {
    artists: known ? artists.length : null,
    albums: known ? albums.length : null,
    tracks: state.total,
  };
  const counts: Partial<Record<OnlineCategory, number>> = {};
  for (const name of SEARCH_CATEGORIES) {
    if (name === 'all') continue;
    const kind = ONLINE_KIND_OF[name];
    const { [name]: local = 0 } = scope === 'online' ? {} : libraryCounts;
    const reachable = scope !== 'library' && searchable.includes(kind);
    const failed = reachable && kinds[kind].status === 'failed';
    const remote = reachable && !failed ? onlineCount(kinds[kind]) : 0;
    // 在线没取到时只算媒体库的；媒体库也没有时不写 0，页签变淡会让人以为搜过了没有
    if (local !== null && remote !== null && (local || !failed)) counts[name] = local + remote;
  }
  const categories = SEARCH_CATEGORIES.filter(
    (name) => (scope !== 'library' || inLibrary(name)) && !(name === 'mvs' && videoPlatform),
  );
  // 合看时媒体库有的分类照样能看，只标平台搜不了的歌单与 MV
  const blocked = unavailableCategories(t, platform, searchable);
  const unavailable =
    scope === 'online'
      ? blocked
      : {
          ...(blocked.playlists ? { playlists: blocked.playlists } : {}),
          ...(blocked.mvs ? { mvs: blocked.mvs } : {}),
        };
  const renderTabs = (narrow: boolean, measure: RefCallback<HTMLElement>) => (
    <SearchCategoryTabs
      category={category}
      categories={categories}
      narrow={narrow}
      videos={videoPlatform && scope === 'online'}
      unavailable={unavailable}
      counts={counts}
      measure={measure}
      onChoose={chooseCategory}
    />
  );
  const kindOf = category === 'all' ? null : ONLINE_KIND_OF[category];
  return (
    <section className={styles.root} data-page="search" aria-label={t('place.search')}>
      <SearchHeader
        text={text}
        source={
          sources && (
            <SearchSourceMenu
              options={sourceOptions}
              selected={scope === 'online' ? platform : scope}
              counts={{
                library: libraryCounts[category] ?? null,
                [platform]: kindOf && onlineCount(kinds[kindOf]),
              }}
              merged={included}
              onChoose={chooseSource}
            />
          )
        }
      />
      {scope === 'online' || !inLibrary(category) ? (
        <OnlineResults
          key={onlineEntry.key}
          text={text}
          search={online}
          category={category}
          onCategory={toOnline}
          renderTabs={renderTabs}
          titled={scope === 'all'}
          focus={onlineEntry.focus}
          resume={onlineResume}
        />
      ) : (
        <LibraryResults
          text={text}
          results={results}
          menu={menu}
          tracks={tracks}
          category={category}
          onCategory={toLibrary}
          renderTabs={renderTabs}
          renderOnline={
            merged
              ? (scroller) => (
                  <OnlineSection
                    text={text}
                    search={online}
                    category={category}
                    localTracks={state.tracks}
                    scroller={scroller}
                    onCategory={toOnline}
                  />
                )
              : undefined
          }
          onSearchOnline={sources ? () => go(category, 'online') : undefined}
        />
      )}
    </section>
  );
}
