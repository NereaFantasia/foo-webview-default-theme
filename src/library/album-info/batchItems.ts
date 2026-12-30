import { albumArtistOf, type Album } from '../../host/libraryContract.ts';
import { defineLocalPref } from '../../kit/localPref.ts';
import { losesWavText } from '../../track/tagEdits.ts';
import { albumProposals, folderFacts, type AlbumField, type FieldProposal } from './albumFields.ts';
import {
  BATCH_FIELDS,
  tagsFromList,
  type AlbumGaps,
  type BatchField,
  type FieldGaps,
} from './albumGaps.ts';
import type { FoundFacts, LookupRecord } from './albumLookups.ts';
import type { AlbumSourceId } from './albumSources.ts';

export const isBatchField = (field: AlbumField): field is BatchField =>
  BATCH_FIELDS.some((item) => item === field);

/** 「补全内容」里选了哪几项，至少一项 */
export const BATCH_FIELDS_PREF = defineLocalPref<readonly BatchField[]>({
  key: 'default-theme.album-batch-fields.v1',
  fallback: BATCH_FIELDS,
  parse(raw) {
    const names = raw.split(',');
    const fields = BATCH_FIELDS.filter((field) => names.includes(field));
    return fields.length ? fields : undefined;
  },
  format: (fields) => fields.join(','),
});

/**
 * - waiting：还没查到内容，仍有来源要问
 * - ready：有把握的内容可以直接填进空着的字段
 * - confirm：查到了内容，但要用户核对
 * - none：各来源都没有认出
 * - done：查过了没有可补的，已写入，用户标了忽略，或是改不了的 WAV
 */
export const BATCH_GROUPS = ['waiting', 'ready', 'confirm', 'none', 'done'] as const;
export type BatchGroup = (typeof BATCH_GROUPS)[number];

export type WrittenFields = ReadonlyMap<BatchField, string>;

export interface BatchItem {
  readonly key: string;
  readonly album: Album;
  /** 只含「补全内容」里选了的字段 */
  readonly gaps: FieldGaps;
  readonly group: BatchGroup;
  /** 能填进空着的字段的内容，有把握的 `on` 为真；与现有值不同的不列 */
  readonly proposals: readonly FieldProposal[];
  /** 勾选了，写入时包括这一张 */
  readonly on: boolean;
  readonly found: readonly FoundFacts[];
  /** 还要问的来源 */
  readonly left: readonly AlbumSourceId[];
  /** 在 `done` 一组里的缘由 */
  readonly outcome: 'written' | 'checked' | 'ignored' | 'wav' | null;
  /** 这次运行期间写入的字段与内容 */
  readonly written: WrittenFields;
}

export interface BatchItemState {
  /** 查找的记录；没查过或已作废时为 null */
  readonly record: LookupRecord | null;
  /** 用户取消了勾选 */
  readonly skipped: boolean;
  /** 用户在对话框里核对并写入过，剩下的不再要求核对 */
  readonly reviewed: boolean;
  /** 宿主拒绝写入过这张 WAV 专辑 */
  readonly refused: boolean;
  readonly written: WrittenFields;
  readonly fields: readonly BatchField[];
  /** 能用的来源 */
  readonly sources: readonly AlbumSourceId[];
  /** 媒体库里已有的流派写法 */
  readonly genres: ReadonlyMap<string, string>;
}

/** 还值得问哪几个来源。网易云没有编号，MusicBrainz 没有流派，QQ 音乐只在两家都没有认出时问 */
function sourcesLeft(
  gaps: FieldGaps,
  record: LookupRecord | null,
  available: readonly AlbumSourceId[],
): readonly AlbumSourceId[] {
  const open = (id: AlbumSourceId) => available.includes(id) && !record?.asked.includes(id);
  const found = !!record?.found.length;
  const left: AlbumSourceId[] = [];
  if (open('wy') && (gaps.date || gaps.genre || gaps.label)) left.push('wy');
  if (open('mb') && (gaps.label || gaps.catalog || (!found && !left.length))) left.push('mb');
  if (open('tx') && !left.length && !found && (gaps.date || gaps.label)) left.push('tx');
  return left;
}

/** 按专辑缺的字段与查到的内容算出这一张归在哪一组、能填哪些字段 */
export function batchItem(entry: AlbumGaps, state: BatchItemState): BatchItem {
  const { key, album } = entry;
  const { record, written } = state;
  const found = record?.found ?? [];
  const gaps: FieldGaps = Object.fromEntries(
    state.fields.flatMap((field) => (entry.gaps[field] ? [[field, entry.gaps[field]]] : [])),
  );
  const folder = folderFacts(album.firstTrackPath);
  const facts = found.map((item) => item.facts);
  const proposals = albumProposals(
    tagsFromList(entry),
    folder ? [...facts, folder] : facts,
    new Map(),
    state.genres,
  ).filter(
    ({ field, now }) =>
      now === null &&
      isBatchField(field) &&
      state.fields.includes(field) &&
      !written.has(field) &&
      // 清单里没有编号，只写在一部分曲目上时无从比对
      (field !== 'catalog' || gaps.catalog === 'all'),
  );
  const left = sourcesLeft(gaps, record, state.sources);
  const base = { key, album, gaps, proposals, on: false, found, left, written, outcome: null };
  if (record?.ignored) return { ...base, group: 'done', outcome: 'ignored' };
  // 曲名读取之前只有专辑名与艺人可看，其余的写入时由宿主拒绝
  if (state.refused || losesWavText(album.firstTrackPath, [album.name, albumArtistOf(album)]))
    return { ...base, left: [], group: 'done', outcome: 'wav' };
  if (state.reviewed) return { ...base, group: 'done', outcome: 'written' };
  if (proposals.some(({ on }) => on)) return { ...base, group: 'ready', on: !state.skipped };
  if (proposals.length) return { ...base, group: 'confirm' };
  if (left.length) return { ...base, group: 'waiting' };
  if (written.size) return { ...base, group: 'done', outcome: 'written' };
  return found.length ? { ...base, group: 'done', outcome: 'checked' } : { ...base, group: 'none' };
}
