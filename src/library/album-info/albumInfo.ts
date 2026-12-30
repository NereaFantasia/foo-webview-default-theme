import type { LibraryTrack } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import {
  albumArtistOf,
  albumGroupsAtom,
  albumKeyOf,
  type Album,
} from '../../host/libraryContract.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { briefNoticeAtom } from '../../kit/briefNotice.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import type { MusicStatusService } from '../../playback/musicStatus.ts';
import { statusSource, type MusicStatus } from '../../server/musicProtocol.ts';
import type { InfoTag } from '../../track/info/trackInfoModel.ts';
import {
  losesWavText,
  type TagChange,
  type TagEditsService,
  type TagWriteResult,
} from '../../track/tagEdits.ts';
import { listedAlbum } from '../album-detail/albumDetailOpen.ts';
import { albumsAtom } from '../albums.ts';
import { fetchAlbumTracks, type AlbumTracksFace } from '../albumTracks.ts';
import type { MusicbrainzClient } from '../biography/identity/musicbrainzApi.ts';
import {
  albumProposals,
  changesFor,
  folderFacts,
  SEPARATOR,
  type AlbumFacts,
  type AlbumField,
  type FieldEdit,
  type FieldProposal,
} from './albumFields.ts';
import { isOtherVersion, type LocalSong } from './albumMatch.ts';
import { failureText } from './failureText.ts';
import {
  ALBUM_SOURCES,
  AlbumSourceError,
  compareAlbum,
  findAlbum,
  musicbrainzAlbums,
  platformAlbums,
  withGenres,
  type AlbumCandidate,
  type AlbumSourceId,
  type FoundAlbum,
} from './albumSources.ts';

/** 没有对话框在看、还留着的专辑张数：关掉再打开时，勾选与改过的值都还在 */
const KEEP = 4;
/** 同时读几个文件的标签 */
const READERS = 4;

export type SourceState =
  | { readonly phase: 'searching' }
  | { readonly phase: 'matched'; readonly found: FoundAlbum }
  | { readonly phase: 'none' }
  | { readonly phase: 'failed' }
  /** 登录后才能查 */
  | { readonly phase: 'sign-in' }
  /** 在线音乐模块没有安装 */
  | { readonly phase: 'not-installed' };

interface TrackChanges {
  readonly at: number;
  readonly changes: readonly TagChange[];
}

/** 没写进去的文件，与其中第一个的原因 */
export interface WriteFailures {
  readonly kind: 'write' | 'undo';
  readonly count: number;
  readonly paths: readonly string[];
  readonly reason: Exclude<TagWriteResult, 'done'>;
}

export interface AlbumInfo {
  /** 清单还没读回时为 null */
  readonly album: Album | null;
  /** loading：在读曲目与标签；missing：这张已不在媒体库；failed：读不出曲目 */
  readonly phase: 'loading' | 'ready' | 'missing' | 'failed';
  /** 标签读得出来的曲目，按碟、曲、标题排 */
  readonly tracks: readonly LibraryTrack[];
  /** 与 `tracks` 同序 */
  readonly tags: readonly (readonly InfoTag[])[];
  /** 读不出标签的文件数 */
  readonly unread: number;
  readonly sources: Readonly<Record<AlbumSourceId, SourceState>>;
  /** 用户选定了哪个来源的专辑，其余来源照它找；没有选过时为 null */
  readonly chosen: AlbumSourceId | null;
  readonly edits: ReadonlyMap<AlbumField, FieldEdit>;
  /** 正在写入或撤销，按曲目计 */
  readonly job: { readonly done: number; readonly total: number } | null;
  /** 读标签以来写进去的内容，供撤销；没写过或已撤销时为 null */
  readonly written: {
    readonly fields: readonly FieldProposal[];
    readonly files: number;
    readonly changes: readonly TrackChanges[];
  } | null;
  readonly failures: WriteFailures | null;
}

/** 对话框里依次核对的几张专辑 */
export interface AlbumReview {
  /** 专辑键 */
  readonly keys: readonly string[];
  readonly at: number;
  /** 从批量页打开，可以忽略其中一张 */
  readonly batch: boolean;
}

export interface AlbumInfoService {
  /** 对话框打开时有值 */
  readonly review: Atom<AlbumReview | null>;
  /** 最近一次写入或撤销涉及的字段，批量页据此更新那一行 */
  readonly saved: Atom<{
    readonly key: string;
    readonly fields: readonly FieldProposal[];
    readonly undone: boolean;
  } | null>;
  /** 按专辑键存放 */
  readonly infos: Atom<ReadonlyMap<string, AlbumInfo>>;
  /** 媒体库里已有的流派写法，键为小写 */
  readonly genres: Atom<ReadonlyMap<string, string>>;
  open(album: Album): void;
  /** 从批量页依次核对几张，先看第 `at` 张 */
  openAll(albums: readonly Album[], at: number): void;
  /** 前后移动几张；越过末尾时关闭 */
  step(by: number): void;
  close(): void;
  /** 对话框要这张的数据，答放手函数。第一次要时读标签并向各来源查找 */
  want(key: string): () => void;
  /** 重读曲目与标签 */
  reload(key: string): void;
  /** 连不上的来源重查一次 */
  retry(key: string, source: AlbumSourceId): void;
  edit(key: string, field: AlbumField, edit: FieldEdit): void;
  /** 手动查找；失败时拒绝 */
  search(
    source: AlbumSourceId,
    text: string,
    signal: AbortSignal,
  ): Promise<readonly AlbumCandidate[]>;
  /** 与这张专辑的曲目逐首比对；失败时拒绝 */
  compare(
    key: string,
    source: AlbumSourceId,
    candidate: AlbumCandidate,
    signal: AbortSignal,
  ): Promise<FoundAlbum>;
  /** 改用选中的专辑，其余来源按它的名称与艺人重新查找 */
  choose(key: string, source: AlbumSourceId, found: FoundAlbum): void;
  /** 把勾选的各项写进文件。全部写成后出提示并转到下一张，有文件没写进去时停在这一张 */
  write(key: string): Promise<void>;
  /** 写回写入之前的值；之后又被改过的文件不动 */
  undo(key: string): Promise<void>;
  /** 关掉对话框，去设置里登录 */
  openAccounts(): void;
  dispose(): void;
}

const SEARCHING: SourceState = { phase: 'searching' };
const EMPTY: AlbumInfo = {
  album: null,
  phase: 'loading',
  tracks: [],
  tags: [],
  unread: 0,
  sources: { wy: SEARCHING, mb: SEARCHING, tx: SEARCHING },
  chosen: null,
  edits: new Map(),
  job: null,
  written: null,
  failures: null,
};

export const localSongs = (info: Pick<AlbumInfo, 'tracks'>): readonly LocalSong[] =>
  info.tracks.map(({ title, duration }) => ({ title, seconds: duration }));

export const isComplete = (info: Pick<AlbumInfo, 'tracks'>, found: FoundAlbum) =>
  found.matched === info.tracks.length;

/** 认出的专辑里能填进标签的内容；`title` 与 `count` 是媒体库里这张的名称与曲数 */
export function factsOf(
  { title, count }: { readonly title: string; readonly count: number },
  origin: AlbumSourceId,
  { record, matches, matched }: FoundAlbum,
): AlbumFacts {
  const complete = matched === count && !isOtherVersion(title, record.title);
  // 分碟的专辑还要知道文件属于哪张碟，不推音轨号
  const numbers =
    complete && record.discs === 1
      ? matches.flatMap((at) => (at === null ? [] : (record.songs[at]?.number ?? [])))
      : [];
  return {
    origin,
    complete,
    editions: record.editions === true,
    date: record.date,
    genres: record.genres,
    label: record.label,
    catalog: record.catalog,
    barcode: record.barcode,
    artist: record.artists.join(SEPARATOR) || null,
    trackNumbers: numbers.length === count ? numbers.map(String) : null,
  };
}

const matchIn = (info: AlbumInfo, id: AlbumSourceId) => {
  const source = info.sources[id];
  return source.phase === 'matched' ? source.found : null;
};

/** 对照用的那一张：用户选定的，否则是曲目对应最多的，一样多时取排在前面的来源 */
export function matchOf(
  info: AlbumInfo,
): { readonly id: AlbumSourceId; readonly found: FoundAlbum } | null {
  const all = ALBUM_SOURCES.flatMap((id) => {
    const found = matchIn(info, id);
    return found ? [{ id, found }] : [];
  });
  return (
    all.find(({ id }) => id === info.chosen) ??
    all.sort((a, b) => b.found.matched - a.found.matched)[0] ??
    null
  );
}

/** 列出的建议。写入过的几项不在其中 */
export function proposalsOf(
  info: AlbumInfo,
  genres: ReadonlyMap<string, string>,
): readonly FieldProposal[] {
  const first = info.tracks[0];
  const folder = first ? folderFacts(first.absolutePath || first.path) : null;
  const local = { title: info.album?.name ?? '', count: info.tracks.length };
  const facts = ALBUM_SOURCES.flatMap((id) => {
    const found = matchIn(info, id);
    return found ? [factsOf(local, id, found)] : [];
  });
  const all = albumProposals(info.tags, folder ? [...facts, folder] : facts, info.edits, genres);
  // 有文件没写进去时，没写全的几项仍要列出，再写一次
  if (info.failures) return all;
  const written = new Set(info.written?.fields.map(({ field }) => field));
  return all.filter(({ field }) => !written.has(field));
}

/** 这个平台的模块装好了，而且能查专辑 */
export function findsAlbums(status: MusicStatus, platform: Exclude<AlbumSourceId, 'mb'>): boolean {
  const able = statusSource(status, platform)?.capabilities;
  return !!able?.search.includes('album') && able.lists.includes('album');
}

export const filesOf = (tracks: readonly (LibraryTrack | undefined)[]) => pathsOf(tracks).length;
/** 各首所在的文件；整轨的几首共用一个 */
export const pathsOf = (tracks: readonly (LibraryTrack | undefined)[]): readonly string[] => [
  ...new Set(tracks.flatMap((track) => track?.path ?? [])),
];

function withChanges(tags: readonly InfoTag[], changes: readonly TagChange[]): readonly InfoTag[] {
  const names = new Set(changes.map(({ name }) => name));
  return [
    ...tags.filter(({ name }) => !names.has(name)),
    ...changes.flatMap(({ name, after }) => (after.length ? [{ name, values: after }] : [])),
  ];
}

/** 勾选的各项要改哪几首的哪些标签。改了会毁掉原有文字的 WAV 不写，另列出来 */
export function writePlan(
  { tracks, tags }: Pick<AlbumInfo, 'tracks' | 'tags'>,
  fields: readonly FieldProposal[],
): { readonly plan: readonly TrackChanges[]; readonly wavs: readonly string[] } {
  const plan: TrackChanges[] = [];
  const wavs: LibraryTrack[] = [];
  tags.forEach((own, at) => {
    const changes = changesFor(own, at, fields);
    const track = tracks[at];
    if (!changes.length || !track) return;
    const values = withChanges(own, changes).flatMap((tag) => tag.values);
    if (losesWavText(track.path, values)) wavs.push(track);
    else plan.push({ at, changes });
  });
  return { plan, wavs: pathsOf(wavs) };
}

export interface AlbumInfoDeps {
  readonly client: Pick<MusicClient, 'search' | 'list' | 'about'>;
  readonly status: Pick<MusicStatusService, 'state' | 'refresh' | 'reconnect'>;
  readonly musicbrainz: MusicbrainzClient;
  readonly tags: Pick<TagEditsService, 'read' | 'write'>;
  /** 打开设置里各平台的账号 */
  openAccounts(): void;
}

/** 「补全专辑信息」的对话框：读出一张专辑各首的标签，向各来源找同一张专辑，核对后写入，可以撤销 */
export function startAlbumInfo(
  store: Store,
  deps: AlbumInfoDeps,
  host: AlbumTracksFace = fb,
): AlbumInfoService {
  const infos = atom<ReadonlyMap<string, AlbumInfo>>(new Map());
  const review = atom<AlbumReview | null>(null);
  const saved = atom<{
    readonly key: string;
    readonly fields: readonly FieldProposal[];
    readonly undone: boolean;
  } | null>(null);
  const catalogs = {
    wy: platformAlbums(deps.client, 'wy'),
    mb: musicbrainzAlbums(deps.musicbrainz),
    tx: platformAlbums(deps.client, 'tx'),
  };
  const lifetime = new AbortController();
  /** 各张有几处在用；重读或丢掉时中止 `control` 上的请求 */
  const holders = new Map<string, { count: number; control: AbortController }>();
  /** 正在查的来源；重查或手动选定后，先前的答复作废 */
  const asking = new Map<string, AbortController>();
  const askKey = (key: string, id: AlbumSourceId) => `${id}\0${key}`;

  const infoOf = (key: string) => store.get(infos).get(key);
  function patch(key: string, change: Partial<AlbumInfo>): void {
    const now = infoOf(key);
    if (now && !lifetime.signal.aborted)
      store.set(infos, new Map(store.get(infos)).set(key, { ...now, ...change }));
  }
  function patchSource(key: string, id: AlbumSourceId, state: SourceState): void {
    const now = infoOf(key);
    if (now) patch(key, { sources: { ...now.sources, [id]: state } });
  }

  /** 来源此刻查不了专辑时答它的状态，能查时答 null。平台的状态还没读到时算正在查 */
  function blocked(id: AlbumSourceId): SourceState | null {
    if (id === 'mb') return null;
    const read = store.get(deps.status.state);
    if (read.status === 'unknown') return SEARCHING;
    if (read.status === 'failed') return { phase: 'failed' };
    return findsAlbums(read.music, id) ? null : { phase: 'not-installed' };
  }

  async function ask(key: string, id: AlbumSourceId): Promise<void> {
    const info = infoOf(key);
    const holder = holders.get(key);
    if (info?.phase !== 'ready' || !info.album || !holder) return;
    const askedAs = askKey(key, id);
    asking.get(askedAs)?.abort();
    asking.delete(askedAs);
    const state = blocked(id);
    patchSource(key, id, state ?? SEARCHING);
    if (state) return;
    const control = new AbortController();
    asking.set(askedAs, control);
    const signal = AbortSignal.any([control.signal, holder.control.signal]);
    const { album } = info;
    const picked = info.chosen && matchIn(info, info.chosen)?.record;
    const wanted = {
      title: picked ? picked.title : album.name,
      artist: picked ? picked.artist : albumArtistOf(album),
      songs: localSongs(info),
    };
    let next: SourceState;
    try {
      const found = await findAlbum(catalogs[id], wanted, signal);
      next = found ? { phase: 'matched', found } : { phase: 'none' };
    } catch (error) {
      const reason = error instanceof AlbumSourceError ? error.reason : 'offline';
      next = { phase: reason === 'offline' ? 'failed' : reason };
    }
    if (signal.aborted) return;
    asking.delete(askedAs);
    patchSource(key, id, next);
  }

  /** 逐首读标签，与曲目同序；读不出的为 null */
  async function readAll(
    tracks: readonly LibraryTrack[],
    signal: AbortSignal,
  ): Promise<readonly (readonly InfoTag[] | null)[]> {
    const read: (readonly InfoTag[] | null)[] = tracks.map(() => null);
    const queue = tracks.entries();
    await Promise.all(
      Array.from({ length: READERS }, async () => {
        for (const [at, track] of queue)
          if (!signal.aborted) read[at] = await deps.tags.read(track);
      }),
    );
    return read;
  }

  async function load(key: string, album: Album): Promise<void> {
    const holder = holders.get(key);
    if (!holder) return;
    const { signal } = holder.control;
    patch(key, { ...EMPTY, album });
    const rows = await settle(() => fetchAlbumTracks(host, album, { fresh: true }));
    if (signal.aborted) return;
    if (!rows?.length) return patch(key, { phase: rows ? 'missing' : 'failed' });
    const read = await readAll(rows, signal);
    if (signal.aborted) return;
    const tracks = rows.filter((_, at) => read[at]);
    patch(key, {
      phase: tracks.length ? 'ready' : 'failed',
      tracks,
      tags: read.filter((tags) => tags !== null),
      unread: filesOf(rows.filter((_, at) => !read[at])),
    });
    for (const id of ALBUM_SOURCES) void ask(key, id);
  }

  /** 清单里有这张就开始读；清单还没读回时等它 */
  function begin(key: string): void {
    const album = listedAlbum(store.get(albumsAtom), key, store.get(albumGroupsAtom));
    if (album === null) patch(key, { phase: 'missing' });
    else if (album) void load(key, album);
  }

  function restart(key: string): void {
    const holder = holders.get(key);
    if (!holder || infoOf(key)?.job) return;
    holder.control.abort();
    holder.control = new AbortController();
    begin(key);
  }

  /** 再次进来时重读标签：离开期间文件可能在别处改过 */
  async function reread(key: string): Promise<void> {
    const before = infoOf(key);
    if (before?.phase !== 'ready' || before.job) return;
    const next = await readAll(before.tracks, lifetime.signal);
    const now = infoOf(key);
    if (now?.tracks !== before.tracks || now.job) return;
    patch(key, { tags: now.tags.map((old, at) => next[at] ?? old) });
  }

  function prune(): void {
    const idle = [...store.get(infos).keys()].filter(
      (key) => !holders.get(key)?.count && !infoOf(key)?.job,
    );
    const gone = idle.slice(0, Math.max(0, idle.length - KEEP));
    if (!gone.length) return;
    const next = new Map(store.get(infos));
    for (const key of gone) {
      holders.get(key)?.control.abort();
      holders.delete(key);
      next.delete(key);
    }
    store.set(infos, next);
  }

  /** 逐首写入，答没写进去的；写成的同步改手上的标签，没写成的重读 */
  async function apply(
    key: string,
    plan: readonly TrackChanges[],
  ): Promise<{
    readonly done: readonly TrackChanges[];
    readonly failed: readonly [number, TagWriteResult][];
  }> {
    const done: TrackChanges[] = [];
    const failed: [number, TagWriteResult][] = [];
    const tracks = infoOf(key)?.tracks ?? [];
    for (const [index, item] of plan.entries()) {
      const track = tracks[item.at];
      if (!track || lifetime.signal.aborted) break;
      patch(key, { job: { done: index, total: plan.length } });
      const result = await deps.tags.write(track, item.changes);
      if (result === 'done') done.push(item);
      else failed.push([item.at, result]);
      const now = infoOf(key)?.tags ?? [];
      const own = now[item.at] ?? [];
      const next = result === 'done' ? withChanges(own, item.changes) : await deps.tags.read(track);
      if (next) patch(key, { tags: now.map((old, at) => (at === item.at ? next : old)) });
    }
    return { done, failed };
  }

  const failuresOf = (
    kind: WriteFailures['kind'],
    tracks: readonly LibraryTrack[],
    failed: readonly [number, TagWriteResult][],
  ): WriteFailures | null => {
    const reason = failed[0]?.[1];
    if (!reason || reason === 'done') return null;
    const paths = pathsOf(failed.map(([at]) => tracks[at]));
    return { kind, count: paths.length, paths, reason };
  };

  const isOpen = (key: string) => {
    const now = store.get(review);
    return now?.keys[now.at] === key;
  };
  function step(by: number): void {
    const now = store.get(review);
    if (!now) return;
    const at = now.at + by;
    store.set(review, at < now.keys.length ? { ...now, at: Math.max(0, at) } : null);
  }
  const show = (albums: readonly Album[], at: number, batch: boolean) =>
    store.set(review, { keys: albums.map(albumKeyOf), at, batch });

  /** 写成了出提示；没写进去的原因写在对话框里，对话框没在看这一张时也出提示 */
  function report(key: string, files: number, failures: WriteFailures | null): void {
    if (failures && isOpen(key)) return;
    const { album } = infoOf(key) ?? EMPTY;
    const text = failures
      ? failureText(failures)
      : (['albumInfo.writtenOne', 'albumInfo.written'] as const);
    const count = failures?.count ?? files;
    store.set(briefNoticeAtom, {
      text: store.get(pluralAtom)(count, ...text),
      params: { count },
      ...(!failures
        ? { action: { label: 'album.undo', run: () => void undo(key) } }
        : album
          ? { action: { label: 'albumBatch.view', run: () => show([album], 0, false) } }
          : {}),
    });
  }

  async function undo(key: string): Promise<void> {
    const info = infoOf(key);
    if (!info?.written || info.job) return;
    const { fields, changes } = info.written;
    patch(key, { job: { done: 0, total: changes.length }, failures: null });
    const { failed } = await apply(
      key,
      changes.map((item) => ({
        at: item.at,
        changes: item.changes.map(({ name, before, after }) => ({
          name,
          before: after,
          after: before,
        })),
      })),
    );
    const failures = failuresOf('undo', info.tracks, failed);
    patch(key, {
      job: null,
      written: null,
      failures,
      edits: new Map([
        ...info.edits,
        ...fields.map(({ field, text }) => [field, { text, on: true }] as const),
      ]),
    });
    store.set(saved, { key, fields, undone: true });
    if (failures) report(key, 0, failures);
    prune();
  }

  const genres = atom((get): ReadonlyMap<string, string> => {
    const names = new Map<string, string>();
    for (const { genre } of get(albumsAtom).albums)
      for (const name of genre.split(/[;,]\s*/)) if (name) names.set(name.toLowerCase(), name);
    return names;
  });

  const stops = [
    store.sub(albumsAtom, () => {
      for (const [key, info] of store.get(infos))
        if (!info.album && info.phase === 'loading') begin(key);
    }),
    // 装好模块、登录或后端重新连上之后，补查先前查不了的平台
    store.sub(deps.status.state, () => {
      for (const [key, info] of store.get(infos))
        for (const id of ALBUM_SOURCES) {
          const { phase } = info.sources[id];
          const waiting = phase === 'searching' && !asking.has(askKey(key, id));
          if (id !== 'mb' && (waiting || !['searching', 'matched', 'none'].includes(phase)))
            void ask(key, id);
        }
    }),
  ];

  return {
    review: atom((get) => get(review)),
    saved: atom((get) => get(saved)),
    infos: atom((get) => get(infos)),
    genres,
    open: (album) => show([album], 0, false),
    openAll: (albums, at) => show(albums, at, true),
    step,
    close: () => store.set(review, null),
    want(key) {
      const holder = holders.get(key) ?? { count: 0, control: new AbortController() };
      holders.set(key, holder);
      holder.count += 1;
      const known = infoOf(key);
      if (!known) {
        store.set(infos, new Map(store.get(infos)).set(key, EMPTY));
        begin(key);
        deps.status.refresh();
      } else if (holder.count === 1) {
        if (known.phase === 'ready') void reread(key);
        else if (known.phase !== 'loading') restart(key);
      }
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holder.count -= 1;
        prune();
      };
    },
    reload: restart,
    retry(key, id) {
      if (id === 'mb') return void ask(key, id);
      patchSource(key, id, SEARCHING);
      void deps.status.reconnect().then(() => ask(key, id));
    },
    edit(key, field, edit) {
      const info = infoOf(key);
      if (!info || info.job) return;
      const edits = new Map(info.edits).set(field, { ...info.edits.get(field), ...edit });
      patch(key, { edits });
    },
    search: (id, text, signal) => catalogs[id].search(text, signal),
    compare: (key, id, candidate, signal) =>
      compareAlbum(catalogs[id], candidate, localSongs(infoOf(key) ?? EMPTY), signal),
    choose(key, id, found) {
      const askedAs = askKey(key, id);
      asking.get(askedAs)?.abort();
      const control = new AbortController();
      asking.set(askedAs, control);
      // 改过的值与勾选是照原来那一张定的
      patch(key, { chosen: id, edits: new Map() });
      patchSource(key, id, { phase: 'matched', found });
      for (const other of ALBUM_SOURCES) if (other !== id) void ask(key, other);
      void withGenres(catalogs[id], found, control.signal).then((next) => {
        if (control.signal.aborted) return;
        asking.delete(askedAs);
        if (next !== found) patchSource(key, id, { phase: 'matched', found: next });
      });
    },
    async write(key) {
      const info = infoOf(key);
      if (info?.phase !== 'ready' || info.job) return;
      const fields = proposalsOf(info, store.get(genres)).filter(({ on }) => on);
      const { plan } = writePlan(info, fields);
      if (!plan.length) return;
      patch(key, { job: { done: 0, total: plan.length }, failures: null });
      const { done, failed } = await apply(key, plan);
      const failures = failuresOf('write', info.tracks, failed);
      const edits = new Map(info.edits);
      for (const { field, text } of fields)
        // 没全写进去时留着勾选，再写一次只写剩下的
        if (failures) edits.set(field, { text, on: true });
        else edits.delete(field);
      const before = info.written;
      const changes = [...(before?.changes ?? []), ...done];
      const kept = before?.fields.filter((old) => !fields.some(({ field }) => field === old.field));
      const written = done.length
        ? {
            fields: [...(kept ?? []), ...fields],
            files: filesOf(changes.map(({ at }) => info.tracks[at])),
            changes,
          }
        : before;
      patch(key, { job: null, failures, edits, written });
      report(key, filesOf(done.map(({ at }) => info.tracks[at])), failures);
      if (!failures) {
        store.set(saved, { key, fields, undone: false });
        if (isOpen(key)) step(1);
      }
      prune();
    },
    undo,
    openAccounts() {
      store.set(review, null);
      deps.openAccounts();
    },
    dispose() {
      lifetime.abort();
      for (const { control } of holders.values()) control.abort();
      for (const control of asking.values()) control.abort();
      for (const stop of stops) stop();
    },
  };
}

export const albumInfoKey = serviceKey<AlbumInfoService>('albumInfo');
