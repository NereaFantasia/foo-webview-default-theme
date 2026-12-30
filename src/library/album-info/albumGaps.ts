import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import {
  albumKeyOf,
  groupedAlbumKeyOf,
  type Album,
  type AlbumGroups,
  type AlbumKey,
} from '../../host/libraryContract.ts';
import type { InfoTag } from '../../track/info/trackInfoModel.ts';
import { TRACK_LIMIT } from '../libraryTracks.ts';
import { TAG_NAMES } from './albumFields.ts';

/** 批量补全的字段。四项都有的专辑不列 */
export const BATCH_FIELDS = ['date', 'genre', 'label', 'catalog'] as const;
export type BatchField = (typeof BATCH_FIELDS)[number];

/** all：整张都没有；some：只有一部分曲目没有。都有的字段不在里面 */
export type FieldGaps = Readonly<Partial<Record<BatchField, 'all' | 'some'>>>;

export interface AlbumGaps {
  readonly key: AlbumKey;
  readonly album: Album;
  readonly gaps: FieldGaps;
}

export interface AlbumGapsFace {
  library: Pick<typeof fb.library, 'query'>;
}

/** 归到专辑所需的字段 */
const KEY_FIELDS = ['handle', 'album', 'albumArtists', 'artists', 'albumId'];

const missingQuery = (field: BatchField) =>
  `NOT (${TAG_NAMES[field].map((name) => `"${name}" PRESENT`).join(' OR ')})`;

function countByAlbum(tracks: readonly LibraryTrackPartial[], groups: AlbumGroups | null) {
  const counts = new Map<AlbumKey, number>();
  for (const track of tracks) {
    const key = groupedAlbumKeyOf(track, groups);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * 从媒体库的索引里找出缺字段的专辑，不读文件，按 `albums` 的次序答。没有专辑名的曲目不算；
 * 有一次查询失败就答 null
 */
export async function findAlbumGaps(
  host: AlbumGapsFace,
  albums: readonly Album[],
  groups: AlbumGroups | null,
): Promise<readonly AlbumGaps[] | null> {
  const missing = new Map<BatchField, ReadonlyMap<AlbumKey, number>>();
  for (const field of BATCH_FIELDS) {
    const answer = await settle(() =>
      host.library.query(missingQuery(field), '', TRACK_LIMIT, KEY_FIELDS),
    );
    if (!answer || answer.success === false) return null;
    missing.set(field, countByAlbum(answer.tracks, groups));
  }
  return albums.flatMap((album) => {
    if (!album.name) return [];
    const key = albumKeyOf(album);
    const gaps = Object.fromEntries(
      BATCH_FIELDS.flatMap((field) => {
        const count = missing.get(field)?.get(key) ?? 0;
        return count ? [[field, count < album.trackCount ? 'some' : 'all']] : [];
      }),
    ) as FieldGaps;
    return Object.keys(gaps).length ? [{ key, album, gaps }] : [];
  });
}

/**
 * 按专辑清单拼出与逐首标签同形的内容，供 `albumProposals` 比对：第一份带全部已有的字段；
 * 有字段只写在一部分曲目上时，再给一份不带它们的
 */
export function tagsFromList({ album, gaps }: AlbumGaps): readonly (readonly InfoTag[])[] {
  const values: Readonly<Record<BatchField, string>> = {
    date: album.year,
    genre: album.genre,
    label: album.label,
    // 清单里没有编号
    catalog: '',
  };
  const tags = (fields: readonly BatchField[]) =>
    fields.flatMap((field) =>
      values[field] ? [{ name: TAG_NAMES[field][0], values: [values[field]] }] : [],
    );
  const present = BATCH_FIELDS.filter((field) => gaps[field] !== 'all');
  const everywhere = present.filter((field) => !gaps[field]);
  return present.length === everywhere.length ? [tags(present)] : [tags(present), tags(everywhere)];
}
