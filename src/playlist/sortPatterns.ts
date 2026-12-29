import type { ColumnId } from '../table/columns/columns.ts';

/**
 * 排序用的 Title Formatting 串，以及按什么分组
 *
 * 三个消费方共用这一份：列头点击排序、「⋯」里的列表排序、切分组依据时对宿主列表的重排
 * 分开抄会漂——同一个「按艺术家」在三处给出不同的串时，界面上看不出来，只有顺序不一样
 *
 * 串取自 foobox 的 `jsplaylist.js`。它们都带同一条稳定化尾缀
 * `%album artist% → $if(%album%,%date%,'9999') → %album% → %discnumber% → %tracknumber% → %title%`
 * （`'9999'` 把缺专辑的曲目排到末尾），`album` 一档除外
 *
 * 这里只有串与 `id`，各项的文案由画菜单的一层按 `id` 取
 */

const TAIL = "%album artist% | $if(%album%,%date%,'9999') | %album% | %discnumber% | %title%";
const TAIL_WITH_TRACK =
  "%album artist% | $if(%album%,%date%,'9999') | %album% | %discnumber% | %tracknumber% | %title%";

export const SORT_ALBUM_ARTIST = `%album artist% | $if(%album%,%date%,'9999') | %album% | %discnumber% | %tracknumber% | %title%`;
export const SORT_ARTIST = `%artist% | $if(%album%,%date%,'9999') | %album% | %discnumber% | %tracknumber% | %title%`;
export const SORT_ALBUM = '%album% | %discnumber% | %tracknumber% | %title%';
export const SORT_TRACK_NUMBER = `$num(%tracknumber%,6) | ${TAIL}`;
export const SORT_TITLE = `%title% | %album artist% | $if(%album%,%date%,'9999') | %album% | %discnumber% | %tracknumber%`;
export const SORT_PATH = `%path% | $num(%subsong%,6)`;
const SORT_DIRECTORY = `$directory_path(%path%) | ${TAIL_WITH_TRACK}`;
export const SORT_DATE =
  '%date% | %album artist% | %album% | %discnumber% | %tracknumber% | %title%';
export const SORT_GENRE = `%genre% | ${TAIL_WITH_TRACK}`;
export const SORT_RATING = `%rating% | ${TAIL_WITH_TRACK}`;
export const SORT_BITRATE = `$num(%bitrate%,12) | ${TAIL_WITH_TRACK}`;
export const SORT_MODIFIED = `%last_modified% | ${TAIL_WITH_TRACK}`;
export const SORT_PLAY_COUNT = `$num($if2(%play_count%,0),12) | ${TAIL_WITH_TRACK}`;
export const SORT_CODEC = `%codec% | ${TAIL_WITH_TRACK}`;
/** 时长这一档 foobox 没有，是本主题的时长列要用的 */
export const SORT_DURATION = `$num(%length_seconds%,12) | ${TAIL_WITH_TRACK}`;

export type SortChoiceId =
  | 'albumArtist'
  | 'artist'
  | 'album'
  | 'trackNumber'
  | 'title'
  | 'path'
  | 'date'
  | 'genre'
  | 'rating'
  | 'bitrate'
  | 'modified'
  | 'playCount'
  | 'codec'
  | 'duration'
  | 'sampleRate'
  | 'channels'
  | 'fileSize'
  | 'added'
  | 'lastPlayed';

/** 排序子菜单里的一项 */
export interface SortChoice {
  readonly id: SortChoiceId;
  readonly pattern: string;
}

/** 列头排序用的字段表达式 */
export const SORT_CHOICES: readonly SortChoice[] = [
  { id: 'albumArtist', pattern: SORT_ALBUM_ARTIST },
  { id: 'artist', pattern: SORT_ARTIST },
  { id: 'album', pattern: SORT_ALBUM },
  { id: 'trackNumber', pattern: SORT_TRACK_NUMBER },
  { id: 'title', pattern: SORT_TITLE },
  { id: 'path', pattern: SORT_PATH },
  { id: 'date', pattern: SORT_DATE },
  { id: 'genre', pattern: SORT_GENRE },
  { id: 'rating', pattern: SORT_RATING },
  { id: 'bitrate', pattern: SORT_BITRATE },
  { id: 'modified', pattern: SORT_MODIFIED },
  { id: 'playCount', pattern: SORT_PLAY_COUNT },
  { id: 'codec', pattern: SORT_CODEC },
  { id: 'duration', pattern: SORT_DURATION },
  { id: 'sampleRate', pattern: `$num(%samplerate%,12) | ${TAIL_WITH_TRACK}` },
  { id: 'channels', pattern: `$num($info(channels),4) | ${TAIL_WITH_TRACK}` },
  { id: 'fileSize', pattern: `$num(%filesize%,18) | ${TAIL_WITH_TRACK}` },
  { id: 'added', pattern: `%added% | ${TAIL_WITH_TRACK}` },
  { id: 'lastPlayed', pattern: `%last_played% | ${TAIL_WITH_TRACK}` },
];

/** 单击列头时按哪个串排宿主列表；封面与状态列没有能排的字段 */
export const COLUMN_SORT: Readonly<Partial<Record<ColumnId, string>>> = {
  number: SORT_TRACK_NUMBER,
  title: SORT_TITLE,
  artist: SORT_ARTIST,
  rating: SORT_RATING,
  duration: SORT_DURATION,
  album: SORT_ALBUM,
  albumArtist: SORT_ALBUM_ARTIST,
  year: SORT_DATE,
  genre: SORT_GENRE,
  bitrate: SORT_BITRATE,
  codec: SORT_CODEC,
  playCount: SORT_PLAY_COUNT,
  path: SORT_PATH,
  sampleRate: SORT_CHOICES.find((choice) => choice.id === 'sampleRate')?.pattern ?? '',
  channels: SORT_CHOICES.find((choice) => choice.id === 'channels')?.pattern ?? '',
  fileSize: SORT_CHOICES.find((choice) => choice.id === 'fileSize')?.pattern ?? '',
  added: SORT_CHOICES.find((choice) => choice.id === 'added')?.pattern ?? '',
  lastPlayed: SORT_CHOICES.find((choice) => choice.id === 'lastPlayed')?.pattern ?? '',
};

export type GroupModeId =
  'albumSimple' | 'albumArtistAlbumDisc' | 'albumArtist' | 'artist' | 'genre' | 'directory';

/**
 * 分组依据的六档，照 foobox 的默认表（`WSHplaylist.js`）
 *
 * `patterns` 是发给 `playlist.getGroupRuns` 的一级与可选二级键；`sort` 是切到这一档时
 * 对宿主列表做的重排。**必须重排**：游程只认相邻曲目，顺序不对就会碎成一堆单曲组
 *
 * 模式串里不能出现本地化文案——折叠集合与封面缓存都以组键识别分组，翻译一变就全对不上
 */
export interface GroupMode {
  readonly id: GroupModeId;
  readonly patterns: readonly string[];
  readonly sort: string;
}

export const GROUP_MODES: readonly GroupMode[] = [
  { id: 'albumSimple', patterns: ['%album%'], sort: SORT_ALBUM },
  {
    // 默认档：一级按「专辑 | 专辑艺术家」，二级按碟号。专辑在前，行数据未到时组头能直接显示组键
    id: 'albumArtistAlbumDisc',
    patterns: ['%album% | %album artist%', '$if2(%discnumber%,)'],
    sort: SORT_ALBUM_ARTIST,
  },
  { id: 'albumArtist', patterns: ['%album artist%'], sort: SORT_ALBUM_ARTIST },
  { id: 'artist', patterns: ['%artist%'], sort: SORT_ARTIST },
  { id: 'genre', patterns: ['%genre%'], sort: SORT_GENRE },
  { id: 'directory', patterns: ['$directory_path(%path%)'], sort: SORT_DIRECTORY },
];

/** 默认档：「专辑 | 专辑艺术家」加碟号两级 */
export const DEFAULT_GROUP_MODE: GroupModeId = 'albumArtistAlbumDisc';

/** 分组依据：内置一档，或按用户写的串 */
export type GroupChoice = GroupModeId | 'custom';

export function isGroupModeId(value: unknown): value is GroupModeId {
  return GROUP_MODES.some((mode) => mode.id === value);
}

/** 用户写的分组串：一级为空表示没有设置，二级可以留空 */
export interface CustomGroupPatterns {
  readonly primary: string;
  readonly secondary: string;
}

/**
 * 一种分组依据发给宿主的键与重排串。自定义的重排串依次是一级、二级与内置档共用的尾缀，
 * 同一组里的曲目按专辑本来的次序排
 */
export function groupPatternsOf(
  choice: GroupChoice,
  custom: CustomGroupPatterns,
): Pick<GroupMode, 'patterns' | 'sort'> {
  if (choice === 'custom') {
    const patterns =
      custom.secondary.trim() === '' ? [custom.primary] : [custom.primary, custom.secondary];
    return { patterns, sort: [...patterns, TAIL_WITH_TRACK].join(' | ') };
  }
  const mode = GROUP_MODES.find((candidate) => candidate.id === choice);
  return { patterns: mode?.patterns ?? [], sort: mode?.sort ?? '' };
}
