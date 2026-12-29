import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  isTagName,
  rebaseTags,
  startTagEdits,
  tagChanges,
  type TagEdit,
} from '../../../src/track/tagEdits.ts';
import type { InfoTag } from '../../../src/track/info/trackInfoModel.ts';
import type { HostResponse } from '../../fixtures/fakeHost.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const TRACK = makeTrack({ path: 'file://E:/Music/a.flac', subsong: 2 });
const tag = (name: string, ...values: string[]): InfoTag => ({ name, values });

afterEach(() => vi.useRealTimers());

/** 一份放在内存里的文件标签：写入照宿主的规则改它，并报告写完 */
function setup(initial: Record<string, string | string[]>) {
  const host = installFakeHost();
  let file = initial;
  const complete = (success = true) =>
    host.emit('metadata:writeComplete', {
      operation: 'write',
      path: 'file://E:/Music/a.flac|subsong:2',
      subsong: 2,
      code: success ? 0 : 2,
      success,
      status: success ? 'success' : 'error',
    });
  host.answer(
    'metadata.readRaw',
    () =>
      ({
        success: true,
        path: '',
        source: 'file',
        tags: file,
        info: { duration: 1, bitrate: 1, sampleRate: 44100, channels: 2, codec: 'FLAC' },
      }) satisfies HostResponse<'metadata.readRaw'>,
  );
  const answerWrite = (store: (tags: Record<string, unknown>) => void) =>
    host.answer('metadata.write', (params) => {
      store(Object(params['tags']));
      queueMicrotask(() => complete());
      return { success: true, path: '', note: '', dispatched: true };
    });
  answerWrite((tags) => {
    const next = { ...file };
    for (const [name, value] of Object.entries(tags)) {
      if (value === null) delete next[name];
      else if (Array.isArray(value)) next[name] = value.length === 1 ? value[0] : value;
    }
    file = next;
  });
  const store = createStore();
  const edits = startTagEdits(store, host.fb);
  onTestFinished(() => edits.dispose());
  return {
    host,
    edits,
    answerWrite,
    file: () => file,
    setFile: (next: typeof file) => (file = next),
    edit: (): TagEdit | undefined => store.get(edits.edits).get(TRACK.handle),
    /** 把一个字段改成这些值 */
    type(name: string, ...values: string[]) {
      const draft = store.get(edits.edits).get(TRACK.handle)?.draft ?? [];
      edits.change(TRACK, [...draft.filter((item) => item.name !== name), tag(name, ...values)]);
    },
  };
}

describe('标签的差别', () => {
  it('没填的空值不算改动，清空算删除，字段名不分大小写', () => {
    const base = [tag('Title', 'A'), tag('ARTIST', 'X', 'Y'), tag('DATE', '2005')];
    expect(tagChanges(base, base)).toEqual([]);
    expect(tagChanges(base, [tag('TITLE', 'A'), tag('ARTIST', 'X', 'Y', ''), base[2]!])).toEqual(
      [],
    );
    expect(tagChanges(base, [base[0]!, tag('ARTIST', 'Y', 'X'), tag('DATE', ' ')])).toEqual([
      { name: 'ARTIST', before: ['X', 'Y'], after: ['Y', 'X'] },
      { name: 'DATE', before: ['2005'], after: [] },
    ]);
  });

  it('文件变了：没改过的换成新的，改过、删掉与新加的保留草稿', () => {
    const base = [tag('TITLE', 'A'), tag('ALBUM', 'B'), tag('GENRE', 'Jazz')];
    const draft = [tag('TITLE', 'A2'), tag('ALBUM', 'B'), tag('BPM', '90')];
    const next = [tag('TITLE', 'A3'), tag('ALBUM', 'B3'), tag('GENRE', 'Jazz'), tag('DATE', '1')];
    const merged = rebaseTags(base, draft, next);
    expect(merged).toEqual([
      tag('TITLE', 'A2'),
      tag('ALBUM', 'B3'),
      tag('DATE', '1'),
      tag('BPM', '90'),
    ]);
  });

  it('字段名只收可打印的 ASCII，不含等号', () => {
    expect(['MY FIELD', 'ISRC'].every(isTagName)).toBe(true);
    expect(['', '曲名', 'A=B', 'A\nB'].some(isTagName)).toBe(false);
  });
});

describe('编辑一首曲目的标签', () => {
  it('只写改过的字段：多值按顺序，清空的删除，分轨带上序号；撤销写回原值', async () => {
    const before = { TITLE: 'A', ARTIST: ['X', 'Y'], DATE: '2005', LABEL: 'L' };
    const page = setup(before);
    await page.edits.begin(TRACK);
    page.type('ARTIST', 'Y', 'Z', '');
    page.type('DATE', '');
    page.type('BPM', '90');
    await expect(page.edits.save(TRACK)).resolves.toBe(true);
    expect(page.host.callsTo('metadata.write').at(-1)).toMatchObject({
      cueIndex: 2,
      tags: { ARTIST: ['Y', 'Z'], DATE: null, BPM: ['90'] },
    });
    expect(page.edit()).toMatchObject({ phase: 'idle', outcome: 'saved' });
    await expect(page.edits.undo(TRACK)).resolves.toBe(true);
    expect(page.file()).toEqual(before);
    expect(page.edit()).toMatchObject({ outcome: 'undone', undo: [] });
  });

  it('要改的字段在别处变了：不写入，草稿留着，对照换成新的', async () => {
    const page = setup({ TITLE: 'A', ALBUM: 'B' });
    await page.edits.begin(TRACK);
    page.type('TITLE', 'Mine');
    page.setFile({ TITLE: 'Theirs', ALBUM: 'B2' });
    await expect(page.edits.save(TRACK)).resolves.toBe(false);
    expect(page.host.callsTo('metadata.write')).toEqual([]);
    const edit = page.edit();
    expect(edit).toMatchObject({ phase: 'editing', outcome: 'changed' });
    expect(tagChanges(edit?.base ?? [], edit?.draft ?? [])).toEqual([
      { name: 'TITLE', before: ['Theirs'], after: ['Mine'] },
    ]);
    await expect(page.edits.save(TRACK)).resolves.toBe(true);
    expect(page.file()).toEqual({ TITLE: 'Mine', ALBUM: 'B2' });
  });

  it('宿主报告写完、读到的却不同：只留下没写进去的那几处', async () => {
    vi.useFakeTimers();
    const page = setup({ TITLE: 'A' });
    page.answerWrite(() => page.setFile({ TITLE: 'B' }));
    await page.edits.begin(TRACK);
    page.type('TITLE', 'B');
    page.type('MOOD', 'Calm');
    const saved = page.edits.save(TRACK);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(saved).resolves.toBe(false);
    const edit = page.edit();
    expect(edit).toMatchObject({ phase: 'editing', outcome: 'failed' });
    expect(tagChanges(edit?.base ?? [], edit?.draft ?? [])).toEqual([
      { name: 'MOOD', before: [], after: ['Calm'] },
    ]);
  });

  it('WAV 拒写与别的失败分开；读不出时不进入编辑', async () => {
    const page = setup({ TITLE: 'A' });
    page.host.answer('metadata.write', {
      ...hostFailure('NOT_SUPPORTED'),
      details: { reason: 'wavInfoNonAscii', field: 'TITLE' },
    });
    await page.edits.begin(TRACK);
    page.type('TITLE', '曲名');
    await page.edits.save(TRACK);
    expect(page.edit()?.outcome).toBe('ascii');
    page.host.answer('metadata.write', hostFailure('OPERATION_FAILED'));
    await page.edits.save(TRACK);
    expect(page.edit()?.outcome).toBe('failed');
    page.edits.clear(TRACK);
    page.host.answer('metadata.readRaw', hostFailure('NOT_FOUND'));
    await page.edits.begin(TRACK);
    expect(page.edit()).toMatchObject({ phase: 'idle', outcome: 'unread' });
  });

  it('保存之后标签又变了：撤销不覆盖', async () => {
    const page = setup({ TITLE: 'A' });
    await page.edits.begin(TRACK);
    page.type('TITLE', 'B');
    await page.edits.save(TRACK);
    page.setFile({ TITLE: 'C' });
    await expect(page.edits.undo(TRACK)).resolves.toBe(false);
    expect(page.file()).toEqual({ TITLE: 'C' });
    expect(page.edit()?.outcome).toBe('undoChanged');
  });
});
