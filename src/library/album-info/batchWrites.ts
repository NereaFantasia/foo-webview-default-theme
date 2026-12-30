import type { LibraryTrack } from 'foo-webview-sdk';
import { settle } from '../../host/hostCall.ts';
import type { InfoTag } from '../../track/info/trackInfoModel.ts';
import type { TagChange, TagEditsService, TagWriteResult } from '../../track/tagEdits.ts';
import { fetchAlbumTracks, type AlbumTracksFace } from '../albumTracks.ts';
import { albumProposals, changesFor, folderFacts } from './albumFields.ts';
import type { BatchItem } from './batchItems.ts';

export type FailedWrite = readonly [track: LibraryTrack, reason: Exclude<TagWriteResult, 'done'>];

export interface TrackWrite {
  readonly track: LibraryTrack;
  readonly changes: readonly TagChange[];
}

/** 一张专辑里要写的内容，按文件里此刻的标签算；取不到曲目时答 null */
export async function planWrites(
  host: AlbumTracksFace,
  tags: Pick<TagEditsService, 'read'>,
  genres: ReadonlyMap<string, string>,
  { album, proposals, found }: BatchItem,
): Promise<{
  readonly writes: readonly TrackWrite[];
  readonly unread: readonly LibraryTrack[];
} | null> {
  const wanted = new Map(proposals.flatMap((item) => (item.on ? [[item.field, item]] : [])));
  const rows = await settle(() => fetchAlbumTracks(host, album, { fresh: true }));
  if (!rows?.length) return null;
  const read: (readonly InfoTag[] | null)[] = [];
  for (const track of rows) read.push(await tags.read(track));
  const tracks = rows.filter((_, at) => read[at]);
  const own = read.filter((item) => item !== null);
  const folder = folderFacts(album.firstTrackPath);
  const facts = found.map((item) => item.facts);
  const real = albumProposals(
    own,
    folder ? [...facts, folder] : facts,
    new Map([...wanted].map(([field, { text }]) => [field, { text, on: true }])),
    genres,
  );
  // 页面上空着、文件里却已有别的值的不写
  const chosen = real.filter(({ field, now }) => wanted.has(field) && now === null);
  return {
    writes: tracks.flatMap((track, at) => {
      const changes = changesFor(own[at] ?? [], at, chosen);
      return changes.length ? [{ track, changes }] : [];
    }),
    unread: rows.filter((_, at) => !read[at]),
  };
}

/** 逐首写入；答写成的，没写成的记进 `failed` */
export async function applyWrites(
  tags: Pick<TagEditsService, 'write'>,
  writes: readonly TrackWrite[],
  failed: FailedWrite[],
  signal: AbortSignal,
): Promise<readonly TrackWrite[]> {
  const done: TrackWrite[] = [];
  for (const item of writes) {
    if (signal.aborted) break;
    const answer = await tags.write(item.track, item.changes);
    if (answer === 'done') done.push(item);
    else failed.push([item.track, answer]);
  }
  return done;
}

/** 写回 `writes` 之前的值 */
export const reversed = (writes: readonly TrackWrite[]): readonly TrackWrite[] =>
  writes.map(({ track, changes }) => ({
    track,
    changes: changes.map(({ name, before, after }) => ({ name, before: after, after: before })),
  }));
