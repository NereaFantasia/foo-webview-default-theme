import type { DatabaseSync } from 'node:sqlite';
import type {
  MirrorAlbum,
  MirrorArtist,
  MirrorArtistAlbum,
} from '../../src/server/libraryMirrorProtocol.ts';

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** `genre` 是各值用 `", "` 连起来的串，拆不出名字里带逗号的单值；专辑的流派取第一个值 */
function firstValue(genre: string): string {
  return genre.split(', ')[0] ?? '';
}

/**
 * 宿主归并规则下的专辑键：优先使用 `albumId`，否则取（专辑名，首个专辑艺人）。没有专辑名时为 null。
 * 与页面的 `albumKeyOf` 算出的相同
 */
export function builtinAlbumKey(album: string, albumId: unknown, aa1: string): string | null {
  if (!album) return null;
  return typeof albumId === 'string' ? albumId : `${album}\0${aa1}`;
}

/** 各专辑的曲目句柄与这些曲目的内置键，都按库序、内置键去重 */
function membersOf(db: DatabaseSync): Map<string, { handles: string[]; builtins: string[] }> {
  const members = new Map<string, { handles: string[]; builtins: string[] }>();
  const rows = db
    .prepare(
      'SELECT album_key, handle, album, album_id, aa1 FROM tracks WHERE album_key IS NOT NULL ORDER BY seq',
    )
    .all();
  for (const row of rows) {
    const key = text(row.album_key);
    let entry = members.get(key);
    if (!entry) {
      entry = { handles: [], builtins: [] };
      members.set(key, entry);
    }
    entry.handles.push(text(row.handle));
    const builtin = builtinAlbumKey(text(row.album), row.album_id, text(row.aa1));
    if (builtin !== null && !entry.builtins.includes(builtin)) entry.builtins.push(builtin);
  }
  return members;
}

/**
 * 专辑清单：按专辑键分组；曲数、时长、有碟号的不同碟数（没有则 1）；年份与流派取各曲中第一个非空的；
 * 专辑名取首曲的，首曲是库序最靠前的一首。没有 `label` 之类要补读的字段。
 * 不设归并字符串时，分组与专辑艺人都与宿主的 `library.getAlbums` 相同，专辑艺人取首曲的。
 * 设了时（`grouped`）一张专辑可能有几位专辑艺人，取曲目最多的那位，并列时取库序靠前的；每行另带成员曲目的句柄与内置键
 */
export function albumsOf(db: DatabaseSync, grouped: boolean): MirrorAlbum[] {
  const members = grouped ? membersOf(db) : null;
  const rows = db
    .prepare(
      `WITH g AS (
         SELECT album_key, COUNT(*) AS n, SUM(duration) AS dur, MIN(seq) AS first_seq,
                COUNT(DISTINCT CASE WHEN disc > 0 THEN disc END) AS discs
         FROM tracks WHERE album_key IS NOT NULL GROUP BY album_key)
       SELECT g.album_key, g.n, g.dur, g.discs, f.album, f.album_id, f.aa1, f.path, f.abs_path,
         (SELECT t.aa1 FROM tracks t WHERE t.album_key = g.album_key
            GROUP BY t.aa1 ORDER BY COUNT(*) DESC, MIN(t.seq) LIMIT 1) AS top_aa1,
         (SELECT t.date FROM tracks t WHERE t.album_key = g.album_key AND t.date <> ''
            ORDER BY t.seq LIMIT 1) AS year,
         (SELECT t.genre FROM tracks t WHERE t.album_key = g.album_key AND t.genre <> ''
            ORDER BY t.seq LIMIT 1) AS genre
       FROM g JOIN tracks f ON f.album_key = g.album_key AND f.seq = g.first_seq
       ORDER BY g.first_seq`,
    )
    .all();
  return rows.map((row) => {
    const albumArtist = text(grouped ? row.top_aa1 : row.aa1);
    return {
      key: text(row.album_key),
      ...(typeof row.album_id === 'string' ? { albumId: row.album_id } : {}),
      name: text(row.album),
      artist: albumArtist,
      albumArtist,
      trackCount: Number(row.n),
      discCount: Number(row.discs) || 1,
      duration: Number(row.dur),
      year: text(row.year),
      genre: firstValue(text(row.genre)),
      firstTrackPath: text(row.path),
      firstTrackAbsolutePath: text(row.abs_path),
      ...members?.get(text(row.album_key)),
    };
  });
}

/**
 * 艺人清单，规则同 `library.getArtists`（带 `includeAlbums`）：每个艺人值一行；曲数、时长、不同专辑名的数量；
 * 参与的专辑按专辑键列出，与专辑清单的行对得上
 */
export function artistsOf(db: DatabaseSync): MirrorArtist[] {
  const stats = db
    .prepare(
      `SELECT ta.name, COUNT(*) AS n, SUM(t.duration) AS dur, COUNT(DISTINCT NULLIF(t.album, '')) AS albums
       FROM track_artists ta JOIN tracks t ON t.id = ta.track_id GROUP BY ta.name ORDER BY ta.name`,
    )
    .all();
  const credits = new Map<string, MirrorArtistAlbum[]>();
  const refs = db
    .prepare(
      `WITH f AS (
         SELECT album_key, MIN(seq) AS first_seq FROM tracks
         WHERE album_key IS NOT NULL GROUP BY album_key)
       SELECT DISTINCT ta.name, t.album_key, a.album, a.album_id, a.aa1
       FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
         JOIN f ON f.album_key = t.album_key
         JOIN tracks a ON a.album_key = f.album_key AND a.seq = f.first_seq
       ORDER BY ta.name, a.album, a.aa1`,
    )
    .all();
  for (const row of refs) {
    const name = text(row.name);
    const list = credits.get(name) ?? [];
    list.push({
      key: text(row.album_key),
      ...(typeof row.album_id === 'string' ? { albumId: row.album_id } : {}),
      name: text(row.album),
      artist: text(row.aa1),
    });
    credits.set(name, list);
  }
  return stats.map((row) => ({
    name: text(row.name),
    albumCount: Number(row.albums),
    trackCount: Number(row.n),
    totalDuration: Number(row.dur),
    albums: credits.get(text(row.name)) ?? [],
  }));
}
