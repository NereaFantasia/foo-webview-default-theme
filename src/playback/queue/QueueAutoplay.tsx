import { makeStyles, mergeClasses, ToggleButton } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { ENABLED_CONTROL } from '../../theme/controlStyles.ts';
import { useFloatKeyStyles } from '../../theme/keyTray.ts';
import { roleVar } from '../../theme/roles.ts';
import { queueKey } from './queueServices.ts';
import styles from './QueueList.module.css';
import { upListAtom } from './upNext.ts';
import { useAutoplay } from './useAutoplay.ts';

/** 打开时描边、文字与图标取强调色；悬停时文字与图标提亮，描边不变 */
const useOnStyles = makeStyles({
  key: {
    '@media (forced-colors: none)': {
      '--ring-top': 'var(--accent)',
      '--ring': 'var(--accent)',
      '--ring-bottom': 'var(--accent)',
      [ENABLED_CONTROL]: {
        color: 'var(--accent)',
        ':hover': { color: roleVar('text-primary') },
        ':hover:active,:active:focus-visible': { color: roleVar('text-primary') },
      },
    },
  },
});

/** 无限符号。Fluent 图标库没有，按 20 的画框自绘 */
export function InfinityIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden
    >
      <path d="M10 10c1.6 2.4 3 3.5 4.5 3.5a3.5 3.5 0 0 0 0-7c-1.5 0-2.9 1.1-4.5 3.5s-3 3.5-4.5 3.5a3.5 3.5 0 0 1 0-7c1.5 0 2.9 1.1 4.5 3.5Z" />
    </svg>
  );
}

/**
 * 队列列表末尾的「自动播放」开关，用在没有 `QueueTools` 的地方。此刻不起作用时下面写原因。放电台，或在播的列表不是
 * 播放序列时不显示开关。`children` 排在开关左边，开关不显示时照常出现；`only` 为真时只出 `children`
 */
export function QueueAutoplay({
  children,
  only = false,
}: {
  readonly children?: ReactNode;
  readonly only?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { deps } = useService(queueKey);
  const { list } = useAtomValueRawSync(upListAtom);
  const keys = useFloatKeyStyles();
  const on = useOnStyles();
  const reasonId = useId();
  const autoplay = useAutoplay();
  const shown =
    !only && autoplay && !autoplay.inRadio && list?.name === deps.libraryList ? autoplay : null;
  if (!shown && !children) return null;
  return (
    <div className={styles.autoplay} data-queue-foot>
      <div className={styles.choices}>
        {children}
        {shown && (
          <ToggleButton
            className={mergeClasses(keys.key, shown.enabled && on.key)}
            shape="circular"
            icon={<InfinityIcon />}
            checked={shown.enabled}
            aria-describedby={shown.reason ? reasonId : undefined}
            onClick={shown.toggle}
          >
            {t('queue.autoplay')}
          </ToggleButton>
        )}
      </div>
      {shown?.reason && (
        <span id={reasonId} className={styles.autoplayReason}>
          {shown.reason}
        </span>
      )}
    </div>
  );
}
