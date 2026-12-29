// 下载的后半程：给后端写好的临时文件写标签与封面，求出目标路径，移进下载位置

import type { FileOpProgressPayload, MetadataWriteCompletePayload } from 'foo-webview-sdk';
import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import { normalizeHostPath } from '../../host/hostPath.ts';
import { downloadPath } from './naming.ts';
import { replaceFile, tagsOf, type ReplaceHost } from './replaceFile.ts';

const WRITE_TIMEOUT_MS = 30_000;
/** 跨盘移动是复制后删除，无损文件要几秒 */
const MOVE_TIMEOUT_MS = 5 * 60_000;
/** 时长比曲库记录短这么多时当作试听片段 */
const PREVIEW_GAP_SECONDS = 5;
/** 重名时最多试到「 (99)」 */
const MAX_COPIES = 99;

export type FinishHost = {
  readonly metadata: Pick<typeof fb.metadata, 'write' | 'embedArtworkBytes'>;
  readonly titleformat: Pick<typeof fb.titleformat, 'evalFields'>;
  readonly file: Pick<typeof fb.file, 'exists' | 'moveAsync' | 'deleteAsync'>;
} & Pick<typeof fb, 'on'> &
  ReplaceHost;

export interface FinishInput {
  /** 后端写好的临时文件 */
  readonly staged: string;
  readonly extension: string;
  /** `downloadTags` 的结果 */
  readonly tags: Readonly<Record<string, readonly string[]>>;
  /** 值是 Title Formatting 模式，在写好 `tags` 的文件上求值 */
  readonly customFields: readonly { readonly name: string; readonly pattern: string }[];
  readonly cover: Uint8Array | null;
  /** 曲库记录的时长，毫秒；没有时不核对 */
  readonly durationMs: number | null;
  /** 下载位置 */
  readonly root: string;
  /** `patternSegments` 的结果 */
  readonly segments: readonly string[];
  /** 要换掉的原文件；给了就放到它的位置，不用 `root` 与 `segments`，它的标签也带过来 */
  readonly replaces?: string | undefined;
}

/** 结果不是 `saved` 时临时文件还在原处，由调用方清掉 */
export type FinishResult =
  /** `duplicate` 是同一首已在这个路径 */
  | { readonly outcome: 'saved' | 'duplicate'; readonly path: string }
  | {
      readonly outcome:
        | 'tag-failed'
        | 'preview'
        | 'pattern-failed'
        | 'path-too-long'
        | 'move-failed'
        | 'replace-failed';
    };

export type MoveResult = 'saved' | 'exists' | 'path-too-long' | 'move-failed';

/**
 * 发起一次结果走事件的宿主调用。`send` 答从事件里取结果的函数，没发起成答 null。
 * 订阅早于发起，先到的事件留着；超时答 null
 */
async function byEvent<E, T>(
  listen: (handle: (event: E) => void) => () => void,
  send: () => Promise<((event: E) => T | undefined) | null>,
  timeoutMs: number,
): Promise<T | null> {
  const early: E[] = [];
  let read: ((event: E) => T | undefined) | null = null;
  let done: (value: T | null) => void = () => {};
  const result = new Promise<T | null>((resolve) => {
    done = resolve;
  });
  const take = (event: E) => {
    const value = read?.(event);
    if (value !== undefined) done(value);
  };
  const off = listen((event) => (read ? take(event) : early.push(event)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    read = await send();
    if (!read) return null;
    timer = setTimeout(() => done(null), timeoutMs);
    early.forEach(take);
    return await result;
  } finally {
    clearTimeout(timer);
    off();
  }
}

async function write(
  host: FinishHost,
  path: string,
  tags: Readonly<Record<string, readonly string[]>>,
): Promise<boolean> {
  const values = Object.fromEntries(Object.entries(tags).map(([name, list]) => [name, [...list]]));
  const file = normalizeHostPath(path);
  const written = await byEvent<MetadataWriteCompletePayload, boolean>(
    (handle) => host.on('metadata:writeComplete', handle),
    async () => {
      const answer = await settle(() => host.metadata.write(path, values));
      if (!answer?.success) return null;
      return (event) => (normalizeHostPath(event.path) === file ? event.success : undefined);
    },
    WRITE_TIMEOUT_MS,
  );
  return written === true;
}

/** 在一个文件上逐项求值；有一项没求出时答 null */
async function evaluate(
  host: FinishHost,
  path: string,
  patterns: Readonly<Record<string, string>>,
): Promise<Record<string, string> | null> {
  const answer = await settle(() => host.titleformat.evalFields(path, { ...patterns }));
  if (!answer?.success) return null;
  const values: Record<string, string> = {};
  for (const key of Object.keys(patterns)) {
    const value = answer[key];
    if (typeof value !== 'string') return null;
    values[key] = value;
  }
  return values;
}

/** 发起只有一项的批量文件操作，答这一项的结果；没发起成或超时答 null */
const operate = (host: FinishHost, send: () => ReturnType<FinishHost['file']['moveAsync']>) =>
  byEvent<FileOpProgressPayload, FileOpProgressPayload['results'][number]>(
    (handle) => host.on('file:opProgress', handle),
    async () => {
      const answer = await settle(send);
      if (!answer?.success) return null;
      return (event) => (event.operationId === answer.operationId ? event.results[0] : undefined);
    },
    MOVE_TIMEOUT_MS,
  );

/** 移进回收站，成功答 true。`file.delete` 遇到占用会弹系统错误框，批量删除不弹 */
export const trashFile = async (host: FinishHost, path: string): Promise<boolean> =>
  (await operate(host, () => host.file.deleteAsync([path], { moveToTrash: true })))?.status ===
  'ok';

async function move(host: FinishHost, source: string, destination: string): Promise<MoveResult> {
  // `file.move` 会覆盖同名文件，这里要用不覆盖的批量移动
  const item = await operate(host, () =>
    host.file.moveAsync([{ source, destination }], { overwrite: false }),
  );
  if (item?.status === 'ok') return 'saved';
  if (item?.reason === 'already-exists') return 'exists';
  return item?.reason === 'path-too-long' ? 'path-too-long' : 'move-failed';
}

export async function finishDownload(host: FinishHost, input: FinishInput): Promise<FinishResult> {
  const { staged, tags } = input;
  if (!(await write(host, staged, tags))) return { outcome: 'tag-failed' };
  if (input.customFields.length) {
    const patterns = Object.fromEntries(input.customFields.map((f, i) => [`c${i}`, f.pattern]));
    const values = await evaluate(host, staged, patterns);
    if (!values) return { outcome: 'pattern-failed' };
    const custom = Object.fromEntries(
      input.customFields.map((f, i) => [f.name, [values[`c${i}`]!]]),
    );
    if (!(await write(host, staged, custom))) return { outcome: 'tag-failed' };
  }
  const { replaces } = input;
  if (replaces) {
    const kept = await tagsOf(host, replaces);
    if (Object.keys(kept).length && !(await write(host, staged, kept)))
      return { outcome: 'tag-failed' };
  }
  // 封面写不进不算下载失败
  if (input.cover) await settle(() => host.metadata.embedArtworkBytes(staged, input.cover!));

  const placed = replaces ? [] : input.segments;
  const patterns = Object.fromEntries(placed.map((pattern, i) => [`s${i}`, pattern]));
  const values = await evaluate(host, staged, { ...patterns, seconds: '%length_seconds_fp%' });
  if (!values) return { outcome: 'pattern-failed' };
  const seconds = Number(values.seconds);
  if (input.durationMs !== null && !(seconds >= input.durationMs / 1000 - PREVIEW_GAP_SECONDS))
    return { outcome: 'preview' };

  if (replaces)
    return replaceFile(
      host,
      {
        move: (source, destination) => move(host, source, destination),
        trash: (path) => trashFile(host, path),
        touch: (path) => write(host, path, { ONLINE_SOURCE: tags.ONLINE_SOURCE ?? [] }),
      },
      staged,
      input.extension,
      replaces,
    );

  const segments = input.segments.map((_, i) => values[`s${i}`]!);
  for (let copy = 1; copy <= MAX_COPIES; copy += 1) {
    const path = downloadPath(input.root, segments, input.extension, copy);
    if (!path) return { outcome: 'path-too-long' };
    const found = await settle(() => host.file.exists(path));
    if (!found?.success) return { outcome: 'move-failed' };
    if (found.exists) {
      const other = await evaluate(host, path, { source: '%online_source%' });
      if (other?.source === tags.ONLINE_SOURCE?.[0]) return { outcome: 'duplicate', path };
      continue;
    }
    const moved = await move(host, staged, path);
    if (moved === 'saved') return { outcome: moved, path };
    if (moved !== 'exists') return { outcome: moved };
  }
  return { outcome: 'move-failed' };
}
