import { MenuItem, MenuItemCheckbox, MenuItemRadio } from '@fluentui/react-components';
import { ReasonTooltip } from '../ReasonTooltip.tsx';
import { SlantTag } from '../SlantTag.tsx';
import type { ContextMenuCommand } from './contextMenuItems.ts';
import { useContextMenuStyles } from './contextMenuStyles.ts';
import { FACT_GAP } from '../factGap.ts';

export interface ContextMenuEntryViewProps {
  readonly entry: ContextMenuCommand;
  readonly onInvoke: (entry: ContextMenuCommand) => void;
}

export function ContextMenuEntryView({ entry, onInvoke }: ContextMenuEntryViewProps) {
  const classes = useContextMenuStyles();
  const secondary = [entry.detail, entry.keys].filter(Boolean).join(FACT_GAP);
  const name = entry.view ?? entry.label;
  const props = {
    ...entry.data,
    icon: entry.icon,
    disabled: entry.disabled,
    content: { className: classes.content },
    secondaryContent: secondary ? { className: classes.secondary, children: secondary } : undefined,
    'data-context-command': entry.id,
    'data-action': entry.id,
    // 先交付命令再关闭；Fluent 的预先关闭会使调用方绑定的操作对象失效
    persistOnClick: true,
    onClick: () => {
      if (!entry.disabled) onInvoke(entry);
    },
    children: entry.badge ? (
      <span className={classes.labelled}>
        {name}
        <SlantTag size="small">{entry.badge}</SlantTag>
      </span>
    ) : (
      name
    ),
  };
  const item =
    entry.check === 'radio' ? (
      <MenuItemRadio {...props} name="context" value={entry.id} />
    ) : entry.check === 'checkbox' ? (
      <MenuItemCheckbox {...props} name="context" value={entry.id} />
    ) : (
      <MenuItem {...props} />
    );
  return <ReasonTooltip reason={entry.reason}>{item}</ReasonTooltip>;
}
