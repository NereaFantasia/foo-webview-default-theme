import type { MessageKey } from '../../i18n/en.ts';
import type { WriteFailures } from './albumInfo.ts';

const FAILURE_TEXT: Readonly<
  Record<'undo' | 'ascii' | 'changed' | 'failed', readonly [one: MessageKey, other: MessageKey]>
> = {
  undo: ['albumInfo.undoFailedOne', 'albumInfo.undoFailed'],
  ascii: ['albumInfo.asciiOne', 'albumInfo.ascii'],
  changed: ['albumInfo.changedOne', 'albumInfo.changed'],
  failed: ['albumInfo.failedOne', 'albumInfo.failed'],
};

/** 没写进去的文件的说明，按单复数各一条 */
export const failureText = ({ kind, reason }: Pick<WriteFailures, 'kind' | 'reason'>) =>
  FAILURE_TEXT[kind === 'undo' ? 'undo' : reason === 'unread' ? 'failed' : reason];
