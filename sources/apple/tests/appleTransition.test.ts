import { expect, it } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import { findAppleTransition } from '../appleTransition.ts';

const signal = new AbortController().signal;
const SONG = { title: 'Days (Remix)', artist: 'ayame', durationMs: 200_000 };

/** 各地区的搜索结果，键是地区 */
function apple(catalogs: Record<string, readonly object[]>) {
  const asked: string[] = [];
  const call = (operation: string, input: unknown) => {
    const { storefront, id } = input as { storefront: string; id?: string };
    asked.push(`${operation} ${storefront}${id ? ` ${id}` : ''}`);
    return Promise.resolve(
      operation === 'candidates'
        ? { by: 'query', items: catalogs[storefront] ?? [] }
        : { audio: `${id} 的分析` },
    );
  };
  return { host: { call }, asked };
}

it('取曲名相同、时长最接近的那一首的分析，曲名里括号内的说明不计', async () => {
  const { host } = apple({
    cn: [
      { id: '1', name: 'Nights', durationMs: 200_000 },
      { id: '2', name: 'Days', durationMs: 200_900 },
      { id: '3', name: 'DAYS【Remix】', durationMs: 200_100 },
      { id: '4', name: 'Days', durationMs: 260_000 },
    ],
  });
  expect(await findAppleTransition(host, 'cn', SONG, signal)).toEqual({
    match: { audio: '3 的分析', durationMs: 200_100 },
  });
});

it('账号地区没有时到日本与美国的目录里找，都没有时答没有', async () => {
  const there = apple({ jp: [{ id: '5', name: 'Days', durationMs: 200_000 }] });
  expect((await findAppleTransition(there.host, 'cn', SONG, signal)).match).not.toBeNull();
  expect(there.asked).toEqual(['candidates cn', 'candidates jp', 'transition jp 5']);

  const nowhere = apple({ us: [{ id: '6', name: 'Days', durationMs: 90_000 }] });
  expect(await findAppleTransition(nowhere.host, 'us', SONG, signal)).toEqual({ match: null });
  expect(new Set(nowhere.asked)).toEqual(new Set(['candidates us', 'candidates jp']));
});

it('目录里署的是社团名、带艺人查不到时，只按曲名再找一次', async () => {
  const { host } = apple({ jp: [{ id: '7', name: 'Days', durationMs: 200_000 }] });
  const call = (operation: string, input: unknown) =>
    (input as { query?: string }).query?.includes('ayame')
      ? Promise.resolve({ by: 'query', items: [] })
      : host.call(operation, input);
  expect(await findAppleTransition({ call }, 'cn', SONG, signal)).toEqual({
    match: { audio: '7 的分析', durationMs: 200_000 },
  });
});

it('给了 ID 时直接取账号地区的这一首，那里没有时再按曲名找', async () => {
  const { host, asked } = apple({});
  expect(await findAppleTransition(host, 'cn', { ...SONG, id: '42' }, signal)).toEqual({
    match: { audio: '42 的分析', durationMs: 200_000 },
  });
  expect(asked).toEqual(['transition cn 42']);

  const { host: other } = apple({ cn: [{ id: '5', name: 'Days', durationMs: 200_000 }] });
  const call = (operation: string, input: unknown) =>
    (input as { id?: string }).id === '42'
      ? Promise.reject(new MusicError('not-found'))
      : other.call(operation, input);
  expect(await findAppleTransition({ call }, 'cn', { ...SONG, id: '42' }, signal)).toEqual({
    match: { audio: '5 的分析', durationMs: 200_000 },
  });
});
