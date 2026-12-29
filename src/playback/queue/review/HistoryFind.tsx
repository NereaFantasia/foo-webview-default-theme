import { makeStyles } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useLayoutEffect, useRef } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { FindBox } from '../../../kit/FindBox.tsx';
import { useCommand } from '../../../nav/useCommand.ts';

const useStyles = makeStyles({ box: { width: '100%', minWidth: 0, maxWidth: '100%' } });

/** 播放历史的查找框，宽由外框定。Esc 先清空，已经空着时退出输入框 */
export function HistoryFind({
  query,
  onQuery,
  takeFocus,
  onLeave,
}: {
  readonly query: string;
  onQuery(query: string): void;
  /** 出现时接过焦点 */
  readonly takeFocus?: boolean;
  /** 空着时按 Esc 交给它，由外框决定焦点去向；缺省只退出输入框 */
  onLeave?(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const input = useRef<HTMLInputElement>(null);
  // 不用 `autoFocus`：它在提交阶段就聚焦，那时 Fluent 的事件回调还没装好，会报错
  useLayoutEffect(() => {
    if (takeFocus) input.current?.focus({ preventScroll: true });
  }, [takeFocus]);
  useCommand({
    id: `queue.review.find.${useId()}`,
    layer: 'input',
    keys: [{ key: 'Escape' }],
    enabled: () => document.activeElement === input.current,
    run: () => {
      if (query) onQuery('');
      else if (onLeave) onLeave();
      else input.current?.blur();
    },
  });
  return (
    <FindBox
      ref={input}
      className={classes.box}
      value={query}
      label={t('albumDetail.find')}
      onText={onQuery}
    />
  );
}
