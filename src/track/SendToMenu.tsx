import {
  Button,
  Caption1,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  MenuDivider,
  MenuItem,
  makeStyles,
  useArrowNavigationGroup,
} from '@fluentui/react-components';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useRef, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import type { ContextMenuEntry } from '../kit/context-menu/contextMenuItems.ts';
import { ReasonTooltip } from '../kit/ReasonTooltip.tsx';
import { Dialog } from '../motion/Surfaces.tsx';
import { FindBox } from '../kit/FindBox.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import type { SendTarget } from './trackListActions.ts';
import styles from './SendToMenu.module.css';

/**
 * 在按钮弹出的 Fluent `Menu` 里画「发送到」的各项，与右键菜单的子菜单是同一份（`sendToItems`）。
 * `disabled` 为真时全部置灰：作用对象还没到手
 */
export function SendToMenuItems({
  entries,
  disabled = false,
}: {
  readonly entries: readonly ContextMenuEntry[];
  readonly disabled?: boolean;
}) {
  return entries.map((entry) => {
    if (entry.kind === 'separator') return <MenuDivider key={entry.id} />;
    if (entry.kind !== 'command') return null;
    return (
      <ReasonTooltip key={entry.id} reason={entry.reason}>
        <MenuItem
          icon={entry.icon}
          disabled={disabled || entry.disabled}
          secondaryContent={entry.detail}
          data-action={entry.id}
          onClick={entry.onSelect}
        >
          {entry.label}
        </MenuItem>
      </ReasonTooltip>
    );
  });
}

/** 一次「更多播放列表…」：打开菜单时的目标清单，与发给其中一张的办法 */
interface SendToRequest {
  readonly targets: readonly SendTarget[];
  send(target: SendTarget): void;
}

const requestAtom = atom<SendToRequest | null>(null);

/**
 * 「更多播放列表…」选中时调：打开对话框，从全部目标里选一张发送。等到下一轮事件循环再开，菜单先关掉、
 * 把焦点还给打开它的地方，对话框关掉时焦点回到那里
 */
export function useSendToMore(): (
  targets: readonly SendTarget[],
  send: (target: SendTarget) => void,
) => void {
  const store = useStore();
  return (targets, send) => {
    setTimeout(() => store.set(requestAtom, { targets, send }), 0);
  };
}

/** 对话框的挂载点，装配层挂一份：各处的「发送到」菜单都可能在菜单关掉之后才开它 */
export function SendToDialogHost() {
  const request = useAtomValueRawSync(requestAtom);
  const store = useStore();
  return request ? (
    <SendToDialog request={request} onClose={() => store.set(requestAtom, null)} />
  ) : null;
}

const useStyles = makeStyles({
  row: { width: '100%', justifyContent: 'space-between', fontWeight: 'inherit' },
});

/** 一行的高度，与 `SendToMenu.module.css` 的 `.row` 相同，按视口渲染时按它排 */
const ROW_HEIGHT = 32;

function SendToDialog({
  request,
  onClose,
}: {
  readonly request: SendToRequest;
  readonly onClose: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const arrows = useArrowNavigationGroup({ axis: 'vertical' });
  const scroller = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const words = text.trim().toLocaleLowerCase();
  const shown = words
    ? request.targets.filter((target) => target.name.toLocaleLowerCase().includes(words))
    : request.targets;
  const virtual = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 6,
    getItemKey: (index) => shown[index]?.guid ?? index,
  });
  // 没有触发键，Fluent 不交还焦点：记下打开时焦点在哪，关掉时还回去
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  useEffect(
    () => () => {
      if (opener?.isConnected) opener.focus();
    },
    [opener],
  );
  return (
    <Dialog open onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t('context.sendToTitle')}</DialogTitle>
          <DialogContent className={styles.content}>
            <FindBox
              label={t('context.sendToFind')}
              value={text}
              onText={(text) => {
                setText(text);
                scroller.current?.scrollTo({ top: 0 });
              }}
            />
            {shown.length === 0 ? (
              <Caption1 className={styles.empty}>{t('context.sendToNoMatch')}</Caption1>
            ) : (
              <div
                ref={scroller}
                className={styles.list}
                role="list"
                aria-label={t('context.sendToTitle')}
                data-send-to-list
                {...arrows}
              >
                <div className={styles.sizer} style={{ height: virtual.getTotalSize() }}>
                  {virtual.getVirtualItems().map((item) => {
                    const target = shown[item.index];
                    if (!target) return null;
                    return (
                      <div
                        key={item.key}
                        role="listitem"
                        className={styles.row}
                        style={{ transform: `translateY(${item.start}px)` }}
                      >
                        <ReasonTooltip
                          reason={target.locked ? t('playlist.lockedReason') : undefined}
                        >
                          <Button
                            appearance="subtle"
                            className={classes.row}
                            disabledFocusable={target.locked}
                            onClick={() => {
                              request.send(target);
                              onClose();
                            }}
                          >
                            <span className={styles.name}>{target.name}</span>
                            {target.locked && <Caption1>{t('context.locked')}</Caption1>}
                          </Button>
                        </ReasonTooltip>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <DialogTrigger disableButtonEnhancement>
              <Button className={controls.field}>{t('common.cancel')}</Button>
            </DialogTrigger>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
