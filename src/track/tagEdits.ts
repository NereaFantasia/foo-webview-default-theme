import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { normalizeHostPath } from '../host/hostPath.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { infoTags, type InfoTag } from './info/trackInfoModel.ts';
import { createTagWrites } from './tagWrites.ts';

/** 一个字段的改动；`before` 为空是新增，`after` 为空是删除 */
export interface TagChange {
  readonly name: string;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

export type TagEditOutcome =
  | 'saved'
  | 'undone'
  /** 读不出文件里的标签 */
  | 'unread'
  /** 编辑期间文件的标签有变化，没有写入 */
  | 'changed'
  /** WAV 的标签里有非 ASCII 文字，宿主拒绝写入，见 `losesWavText` */
  | 'ascii'
  /** 写入失败，或写入后读到的与填写的不同 */
  | 'failed'
  | 'undoChanged'
  | 'undoFailed';

export interface TagEdit {
  readonly phase: 'idle' | 'loading' | 'editing' | 'saving';
  /** 文件里的标签 */
  readonly base: readonly InfoTag[];
  /** 编辑中的标签；值里可以有还没填的空串 */
  readonly draft: readonly InfoTag[];
  readonly outcome: TagEditOutcome | null;
  /** 上一次保存的改动，供撤销 */
  readonly undo: readonly TagChange[];
}

type EditedTrack = Pick<Track, 'handle' | 'path' | 'subsong'>;

export interface TagEditsService {
  /** 按曲目句柄存放；没有编辑过的曲目不在其中。离开页面后草稿仍保留，回来接着改 */
  readonly edits: Atom<ReadonlyMap<string, TagEdit>>;
  /** 从文件读出标签，进入编辑 */
  begin(track: EditedTrack): Promise<void>;
  change(track: EditedTrack, draft: readonly InfoTag[]): void;
  /** 放弃草稿，或收起上一次的结果 */
  clear(track: EditedTrack): void;
  save(track: EditedTrack): Promise<boolean>;
  /** 写回上一次保存之前的值；之后又被改过的不覆盖 */
  undo(track: EditedTrack): Promise<boolean>;
  /** 读出文件里的标签，不进入编辑；读不出时为 null */
  read(track: EditedTrack): Promise<readonly InfoTag[] | null>;
  /**
   * 直接写入几个字段，不经草稿，写后重读核对。文件里此刻的值与 `before` 不同时不写，答 `changed`。
   * 同一个文件里的几首要逐首调用
   */
  write(track: EditedTrack, changes: readonly TagChange[]): Promise<TagWriteResult>;
  dispose(): void;
}

export type TagWriteResult = 'done' | 'unread' | 'changed' | 'ascii' | 'failed';

/**
 * 写入会不会毁掉这个文件的标签文字。foobar2000 改 WAV 的任何一个标签都会重写整块，其中的非 ASCII 文字变成问号；
 * 写入后标签里仍有这种文字时，宿主整个文件都不写。`values` 是写入后的各个值
 */
export const losesWavText = (path: string, values: readonly string[]): boolean =>
  /\.wav$/i.test(path) && values.some((value) => /\P{ASCII}/u.test(value));

const keyOf = (name: string) => name.toUpperCase();
const filled = (values: readonly string[]) => values.filter((value) => value.trim() !== '');
const same = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);
const valuesOf = (tags: readonly InfoTag[], name: string) =>
  tags.find((tag) => keyOf(tag.name) === keyOf(name))?.values ?? [];

/** 各种标签格式都接受的字段名：可打印的 ASCII 字符，不含等号 */
export const isTagName = (name: string) => /^[\x20-\x3c\x3e-\x7d]+$/.test(name.trim());

/** 草稿与文件的差别。没填的空值不算，全空的字段算删除 */
export function tagChanges(
  base: readonly InfoTag[],
  draft: readonly InfoTag[],
): readonly TagChange[] {
  const names = new Map([...base, ...draft].map(({ name }) => [keyOf(name), name]));
  return [...names.values()].flatMap((name) => {
    const before = valuesOf(base, name);
    const written = valuesOf(draft, name);
    const after = filled(written);
    return same(before, written) || same(filled(before), after) ? [] : [{ name, before, after }];
  });
}

/** 文件的标签变了：没改过的字段换成新读到的，改过的保留草稿 */
export function rebaseTags(
  base: readonly InfoTag[],
  draft: readonly InfoTag[],
  next: readonly InfoTag[],
): readonly InfoTag[] {
  const changed = new Set(tagChanges(base, draft).map(({ name }) => keyOf(name)));
  const has = (tags: readonly InfoTag[], name: string) =>
    tags.some((tag) => keyOf(tag.name) === keyOf(name));
  return [
    ...next.flatMap((tag) => {
      if (!changed.has(keyOf(tag.name))) return [tag];
      return draft.filter(({ name }) => keyOf(name) === keyOf(tag.name));
    }),
    ...draft.filter(({ name }) => changed.has(keyOf(name)) && !has(next, name)),
  ];
}

/** 大文件要整个重写，等这么久，毫秒 */
const WRITE_TIMEOUT_MS = 60_000;
/** 宿主报告写完后仍读到不同的值，再等这么久就下结论，毫秒 */
const SETTLE_MS = 1500;

const IDLE: TagEdit = { phase: 'idle', base: [], draft: [], outcome: null, undo: [] };

const isAsciiRefusal = (details: unknown) =>
  typeof details === 'object' &&
  details !== null &&
  'reason' in details &&
  details.reason === 'wavInfoNonAscii';

export function startTagEdits(
  store: Store,
  host: { readonly metadata: Pick<typeof fb.metadata, 'readRaw' | 'write'> } & Pick<
    typeof fb,
    'on'
  > = fb,
): TagEditsService {
  const edits = atom<ReadonlyMap<string, TagEdit>>(new Map());
  const writes = createTagWrites(WRITE_TIMEOUT_MS, SETTLE_MS);
  const off = host.on('metadata:writeComplete', (payload) => writes.deliver(payload));
  let disposed = false;

  const editOf = ({ handle }: EditedTrack) => store.get(edits).get(handle) ?? IDLE;
  function put({ handle }: EditedTrack, next: TagEdit | null): void {
    if (disposed) return;
    const all = new Map(store.get(edits));
    if (next) all.set(handle, next);
    else all.delete(handle);
    store.set(edits, all);
  }

  async function read(track: EditedTrack): Promise<readonly InfoTag[] | null> {
    const answer = await settle(() =>
      host.metadata.readRaw(trackPathOf(track), { cueIndex: track.subsong }),
    );
    return answer?.success === true ? infoTags(answer.tags) : null;
  }

  /** 写入后重读确认。`tags` 是最后一次读到的，读不出时为 null */
  async function write(
    track: EditedTrack,
    changes: readonly TagChange[],
  ): Promise<{
    readonly result: TagWriteResult;
    readonly tags: readonly InfoTag[] | null;
  }> {
    const current = await read(track);
    if (!current) return { result: 'unread', tags: null };
    if (changes.some(({ name, before }) => !same(valuesOf(current, name), before)))
      return { result: 'changed', tags: current };
    const path = trackPathOf(track);
    const wait = writes.expect(normalizeHostPath(path), track.subsong, async () => {
      const now = await read(track);
      return now && changes.every(({ name, after }) => same(valuesOf(now, name), after));
    });
    const values = changes.map(({ name, after }) => [name, after.length ? [...after] : null]);
    const answer = await settle(() =>
      host.metadata.write(path, Object.fromEntries(values), { cueIndex: track.subsong }),
    );
    if (answer?.success !== true) {
      wait.cancel();
      const refused = answer?.success === false && isAsciiRefusal(answer.details);
      return { result: refused ? 'ascii' : 'failed', tags: current };
    }
    if ((await wait.done) === true) return { result: 'done', tags: null };
    return { result: 'failed', tags: await read(track) };
  }

  return {
    edits: atom((get) => get(edits)),
    async begin(track) {
      if (disposed || editOf(track).phase !== 'idle') return;
      put(track, { ...IDLE, phase: 'loading' });
      const base = await read(track);
      put(
        track,
        base ? { ...IDLE, phase: 'editing', base, draft: base } : { ...IDLE, outcome: 'unread' },
      );
    },
    change(track, draft) {
      const edit = editOf(track);
      if (edit.phase === 'editing') put(track, { ...edit, draft, outcome: null });
    },
    clear(track) {
      const { phase } = editOf(track);
      if (phase === 'editing' || phase === 'idle') put(track, null);
    },
    async save(track) {
      const edit = editOf(track);
      const changes = tagChanges(edit.base, edit.draft);
      if (disposed || edit.phase !== 'editing' || !changes.length) return false;
      put(track, { ...edit, phase: 'saving', outcome: null });
      const { result, tags } = await write(track, changes);
      if (result === 'done') {
        put(track, { ...IDLE, outcome: 'saved', undo: changes });
        return true;
      }
      const base = tags ?? edit.base;
      const draft = rebaseTags(edit.base, edit.draft, base);
      put(track, { ...edit, phase: 'editing', base, draft, outcome: result });
      return false;
    },
    async undo(track) {
      const edit = editOf(track);
      if (disposed || edit.phase !== 'idle' || !edit.undo.length) return false;
      put(track, { ...edit, phase: 'saving', outcome: null });
      const { result } = await write(
        track,
        edit.undo.map(({ name, before, after }) => ({ name, before: after, after: before })),
      );
      const outcome =
        result === 'done' ? 'undone' : result === 'changed' ? 'undoChanged' : 'undoFailed';
      put(track, { ...IDLE, outcome });
      return result === 'done';
    },
    read,
    write: async (track, changes) =>
      disposed || !changes.length ? 'failed' : (await write(track, changes)).result,
    dispose() {
      disposed = true;
      off();
      writes.dispose();
    },
  };
}

export const tagEditsKey = serviceKey<TagEditsService>('tagEdits');
