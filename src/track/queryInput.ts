import { choice } from '../kit/jsonRead.ts';
import { recordOf } from '../kit/localPref.ts';

export type QueryMode = 'text' | 'advanced';
const QUERY_MODES: readonly QueryMode[] = ['text', 'advanced'];

export interface QueryInput {
  readonly mode: QueryMode;
  readonly text: string;
  readonly advancedText: string;
}

export const EMPTY_QUERY_INPUT: QueryInput = { mode: 'text', text: '', advancedText: '' };

/** 读回一份搜索框输入；认不出时答 undefined */
export function readQueryInput(value: unknown): QueryInput | undefined {
  const { mode, text, advancedText } = recordOf(value);
  const known = choice(QUERY_MODES, mode);
  if (!known || typeof text !== 'string' || typeof advancedText !== 'string') return undefined;
  return { mode: known, text, advancedText };
}

export const QUERY_DEBOUNCE_MS = 300;

export function queryInputText(input: QueryInput): string {
  return input.mode === 'advanced' ? input.advancedText : input.text;
}

export function changeQueryText(input: QueryInput, text: string): QueryInput {
  return input.mode === 'advanced' ? { ...input, advancedText: text } : { ...input, text };
}
