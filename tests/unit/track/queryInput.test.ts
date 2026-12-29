import { expect, it } from 'vitest';
import {
  changeQueryText,
  EMPTY_QUERY_INPUT,
  queryInputText,
  readQueryInput,
} from '../../../src/track/queryInput.ts';

it('输入内容不改变模式，编辑和清空仅作用于当前草稿', () => {
  const plain = changeQueryText(EMPTY_QUERY_INPUT, '? %title%');
  expect(plain.mode).toBe('text');
  expect(queryInputText(plain)).toBe('? %title%');
  const advanced = changeQueryText({ ...plain, mode: 'advanced' }, 'genre IS jazz');
  expect(queryInputText(advanced)).toBe('genre IS jazz');
  expect(advanced.text).toBe('? %title%');
  expect(changeQueryText(advanced, '')).toEqual({
    mode: 'advanced',
    text: '? %title%',
    advancedText: '',
  });
  expect(queryInputText({ ...advanced, mode: 'text' })).toBe('? %title%');
  expect(EMPTY_QUERY_INPUT).toEqual({ mode: 'text', text: '', advancedText: '' });
});

it('读回刷新前的搜索框输入：模式与两份草稿都对才收', () => {
  const input = { mode: 'advanced', text: 'a', advancedText: 'genre IS jazz' };
  expect(readQueryInput(input)).toEqual(input);
  expect(readQueryInput({ ...input, mode: 'regex' })).toBeUndefined();
  expect(readQueryInput({ mode: 'text', text: 'a' })).toBeUndefined();
});
