import { describe, expect, it, vi } from 'vitest';
import { startElsewhereMatches, type MatchLookup } from '../../../src/playback/elsewhereMatches.ts';
import type { MusicMatchWrite } from '../../../src/server/musicMatch.ts';
import type { MusicRef } from '../../../src/server/musicObjects.ts';

const asked = { kind: 'track', ref: { platform: 'wy', id: '1' }, platform: 'tx' } as const;
const there = (id: string): MusicRef => ({ platform: 'tx', id });

/** `saved` 是存着的结论，省略时没有存过 */
function setup(saved?: string | null) {
  const writes: MusicMatchWrite[] = [];
  const matches = startElsewhereMatches({
    request: async (path, body) => {
      if (path === '/music/match-save') writes.push(body as MusicMatchWrite);
      const known = saved === undefined ? { known: false } : { known: true, id: saved };
      return { protocol: 1, success: true, data: path === '/music/match' ? known : {} };
    },
  });
  const lookup = {
    open: vi.fn<MatchLookup<MusicRef>['open']>(async (ref) => ref),
    look: vi.fn<MatchLookup<MusicRef>['look']>(async () => there('found')),
    refOf: (ref: MusicRef) => ref,
  };
  return { matches, lookup, writes };
}

describe('跨平台核对的结论', () => {
  it('有结论时不再查找：有对应的按 ID 取，没有的直接答没有', async () => {
    const { matches, lookup, writes } = setup('kept');
    await expect(matches.recall(asked, lookup)).resolves.toEqual(there('kept'));
    const none = setup(null);
    await expect(none.matches.recall(asked, none.lookup)).resolves.toBeNull();
    expect(lookup.look).not.toHaveBeenCalled();
    expect(none.lookup.look).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('对应的那一项已下架或取不到时重新查找，用新的结论换掉旧的；要求重新找时不看旧结论', async () => {
    const { matches, lookup, writes } = setup('gone');
    lookup.open.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('断了'));
    for (let time = 0; time < 2; time += 1)
      await expect(matches.recall(asked, lookup)).resolves.toEqual(there('found'));
    lookup.look.mockResolvedValueOnce(null);
    await expect(matches.recall({ ...asked, fresh: true }, lookup)).resolves.toBeNull();
    expect(writes.map(({ id }) => id)).toEqual(['found', 'found', null]);
  });

  it('没能查完的不存；线索不全时找不到也不存，找到了照存', async () => {
    const { matches, lookup, writes } = setup();
    lookup.look.mockRejectedValueOnce(new Error('请求频繁')).mockResolvedValueOnce(null);
    await expect(matches.recall(asked, lookup)).rejects.toThrow('请求频繁');
    const partial = { ...asked, partial: true };
    await expect(matches.recall(partial, lookup)).resolves.toBeNull();
    expect(writes).toEqual([]);
    await matches.recall(partial, lookup);
    expect(writes.map(({ id }) => id)).toEqual(['found']);
  });

  it('发行不到一个月的标为刚发行', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-30') });
    try {
      const { matches, lookup, writes } = setup();
      for (const releaseDate of ['2026-12-10', '2026-11-10', null])
        await matches.recall({ ...asked, releaseDate }, lookup);
      expect(writes.map(({ recent }) => recent)).toEqual([true, false, false]);
    } finally {
      vi.useRealTimers();
    }
  });
});
