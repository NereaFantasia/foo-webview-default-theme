import { useAtomValue } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../src/i18n/locale.ts';
import { useService } from '../../src/kit/useService.ts';
import {
  searchableCategory,
  unavailableCategories,
} from '../../src/library/search/online/onlineCategories.ts';
import {
  OnlineResults,
  type OnlineResume,
} from '../../src/library/search/online/OnlineResults.tsx';
import type { OnlineCategory, OnlineSearch } from '../../src/library/search/online/onlineSearch.ts';
import { onlineSourcesKey } from '../../src/library/search/online/onlineSources.ts';
import { SearchCategoryTabs } from '../../src/library/search/SearchCategoryTabs.tsx';
import { SearchSourceMenu } from '../../src/library/search/SearchSourceMenu.tsx';
import { SEARCH_CATEGORIES } from '../../src/nav/places.ts';

/** 在线音乐范围单独挂出来：分类与页签照结果页的写法由这里持有 */
export function OnlineResultsHarness({
  search,
  initial,
  resume,
}: {
  readonly search: OnlineSearch;
  readonly initial: OnlineCategory;
  readonly resume: { current: OnlineResume | null };
}) {
  const t = useAtomValue(translateAtom);
  const platform = useAtomValue(search.platform);
  const searchable = useAtomValue(search.searchable);
  const sources = useService(onlineSourcesKey);
  const videos = useAtomValue(sources.videos);
  const options = useAtomValue(sources.options);
  const [category, setCategory] = useState(initial);
  const shown = searchableCategory(searchable, category);
  return (
    <>
      <SearchSourceMenu
        options={options}
        selected={platform}
        counts={{}}
        merged={false}
        onChoose={(source) => {
          if (source !== 'all' && source !== 'library') sources.choose(source);
        }}
      />
      <OnlineResults
        text="Nujabes"
        search={search}
        category={shown}
        onCategory={setCategory}
        renderTabs={(narrow, measure) => (
          <SearchCategoryTabs
            category={shown}
            categories={SEARCH_CATEGORIES.filter((name) => !(videos && name === 'mvs'))}
            measure={measure}
            narrow={narrow}
            videos={videos}
            unavailable={unavailableCategories(t, platform, searchable)}
            onChoose={setCategory}
          />
        )}
        resume={resume}
      />
    </>
  );
}
