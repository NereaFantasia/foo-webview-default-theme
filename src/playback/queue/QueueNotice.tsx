import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { NoticeCard } from '../../kit/NoticeCard.tsx';
import type { QueueUndoNotice } from './queueActions.ts';
import styles from './QueueNotice.module.css';

/** 提示停留多久，毫秒；带「撤销」的那条多留一会儿 */
const FAILED_MS = 4000;
const UNDO_MS = 6000;

export interface QueueNoticeProps {
  /** 刚从「接下来」移除了几首；没有为 null */
  readonly notice: QueueUndoNotice | null;
  /** 命令失败的次数，每多一次出一条 */
  readonly failed: number;
  onUndo(): void;
  onDismiss(): void;
}

/**
 * 固定在队列页底部的一条提示，不跟着列表滚动：从「接下来」移除之后写清几首、带「撤销」，到时收起；命令失败写一句
 * 请再试。两条同时来时后来的那条为准。读屏随出随念
 */
export function QueueNotice({ notice, failed, onUndo, onDismiss }: QueueNoticeProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const [failure, setFailure] = useState(false);
  const [seen, setSeen] = useState({ failed, notice });
  if (seen.failed !== failed || seen.notice !== notice) {
    setSeen({ failed, notice });
    if (seen.failed !== failed) setFailure(true);
    else if (notice !== null) setFailure(false);
  }
  const latest = useRef(onDismiss);
  useLayoutEffect(() => {
    latest.current = onDismiss;
  });

  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(false), FAILED_MS);
    return () => clearTimeout(timer);
  }, [failure, failed]);

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => latest.current(), UNDO_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  let content = null;
  if (failure) {
    content = (
      <NoticeCard intent="error" onDismiss={() => setFailure(false)}>
        {t('queue.commandFailed')}
      </NoticeCard>
    );
  } else if (notice !== null) {
    content = (
      <NoticeCard
        intent="success"
        action={{
          label: t('queue.undo'),
          run() {
            onDismiss();
            onUndo();
          },
        }}
        onDismiss={onDismiss}
      >
        {t(plural(notice.count, 'queue.removedOne', 'queue.removed'), { count: notice.count })}
      </NoticeCard>
    );
  }
  return (
    <div className={styles.layer}>
      <div className={styles.notice} role="status" data-queue-notice={content ? '' : undefined}>
        {content}
      </div>
    </div>
  );
}
