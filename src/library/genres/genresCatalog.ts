import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import { albumGroupsAtom } from '../../host/libraryContract.ts';
import { albumsAtom } from '../albums.ts';
import { genreValuesAtom, type GenreValuesService } from '../genreValues.ts';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { buildGenres, type GenreEntry } from './genresModel.ts';
import { findGenreIssues, type GenreIssue } from './genresTidy.ts';

export interface GenresCatalogState {
  readonly status: 'idle' | 'loading' | 'ready' | 'failed';
  readonly entries: readonly GenreEntry[];
  /** 按流派名给出的整理提示；用户忽略过的不在里面 */
  readonly issues: ReadonlyMap<string, readonly GenreIssue[]>;
  readonly generation: number;
}
const INITIAL: GenresCatalogState = {
  status: 'idle',
  entries: [],
  issues: new Map(),
  generation: 0,
};
const stateAtom = atom<GenresCatalogState>(INITIAL);
export const genresCatalogAtom: Atom<GenresCatalogState> = atom((get) => get(stateAtom));

export interface GenresCatalogService {
  want(): void;
  retry(): Promise<void>;
  dispose(): void;
}

/**
 * 流派目录：整库曲目按流派标签值归类。标签值的读取归共用的流派值服务；读失败、整库重读与补读途中都保留
 * 旧目录，同一份标签值与专辑清单不重建。整理提示只依赖流派名与曲目数：用户忽略了某个名字时
 * 只重算提示，不重新归类整库曲目
 */
export function startGenresCatalog(
  store: Store,
  values: Pick<GenreValuesService, 'want' | 'retry'>,
  ignored: Atom<ReadonlySet<string>> = atom<ReadonlySet<string>>(new Set<string>()),
): GenresCatalogService {
  store.set(stateAtom, INITIAL);
  let wanted = false;
  let built: {
    readonly values: unknown;
    readonly albums: unknown;
    readonly groups: unknown;
  } | null = null;
  const update = (change: Partial<GenresCatalogState>) =>
    store.set(stateAtom, { ...store.get(stateAtom), ...change });
  const issuesOf = (entries: readonly GenreEntry[]) =>
    findGenreIssues(
      entries.map((entry) => ({ key: entry.key, trackCount: entry.tracks.length })),
      store.get(ignored),
    );

  const mark = (status: GenresCatalogState['status']) => {
    if (store.get(stateAtom).status !== status) update({ status });
  };

  function sync(): void {
    if (!wanted) return;
    const library = store.get(libraryTracksAtom);
    const read = store.get(genreValuesAtom);
    if (library.status === 'failed' || read.status === 'failed') mark('failed');
    else if (library.generation === 0 || read.status === 'loading') mark('loading');
    else if (
      library.status === 'ready' &&
      read.status === 'ready' &&
      read.generation === library.generation
    ) {
      const { albums } = store.get(albumsAtom);
      const groups = store.get(albumGroupsAtom);
      if (built?.values === read.values && built.albums === albums && built.groups === groups)
        mark('ready');
      else {
        built = { values: read.values, albums, groups };
        const entries = buildGenres([...library.byHandle.values()], read.values, albums, groups);
        update({
          status: 'ready',
          entries,
          issues: issuesOf(entries),
          generation: read.generation,
        });
      }
    }
    // 其余是整库重读途中：旧目录照旧，等新一代的标签值
  }

  const offs = [
    store.sub(libraryTracksAtom, sync),
    store.sub(genreValuesAtom, sync),
    store.sub(albumsAtom, sync),
    store.sub(ignored, () => update({ issues: issuesOf(store.get(stateAtom).entries) })),
  ];
  return {
    want() {
      if (!offs.length) return;
      wanted = true;
      values.want();
      sync();
    },
    async retry() {
      if (offs.length) await values.retry();
    },
    dispose() {
      wanted = false;
      for (const off of offs.splice(0)) off();
    },
  };
}
