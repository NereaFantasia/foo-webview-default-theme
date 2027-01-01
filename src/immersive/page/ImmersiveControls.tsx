import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ArrowMinimize20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { FocusEvent } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { EscapeClaim } from '../scene/sceneContext.ts';
import type { ImmersiveShell } from './immersiveShell.ts';
import styles from './ImmersiveControls.module.css';
import { BrowseKey } from './BrowseKey.tsx';
import { SettingsKey } from './SettingsKey.tsx';
import { keyHint } from '../../nav/commandRegistry.ts';

export interface ImmersiveControlsProps {
  readonly shell: Pick<ImmersiveShell, 'leave'> | null;
  /** 控件层此刻该不该显示；藏起时淡出且不接指针 */
  readonly shown: boolean;
  /** 焦点进出控件层时叫，参数是焦点此刻在不在层里 */
  readonly onFocusWithin: (inside: boolean) => void;
  /** 设置的编辑开着：顶部的键全部让位，只留编辑面板 */
  readonly editing?: boolean;
  /** 场景临时接管退出键时它的含义；没有时退出键离开这一页 */
  readonly escape?: EscapeClaim | null;
  /**
   * 场景挂进控制层的几个点：左边浏览键之后与右边设置键之前放场景自己的键，编辑面板铺在整层之上；不给也行
   */
  readonly slotRefs?: {
    readonly views: (element: HTMLElement | null) => void;
    readonly edit: (element: HTMLElement | null) => void;
    readonly corner: (element: HTMLElement | null) => void;
  };
}

interface ExitKeyProps {
  readonly label: string;
  /** 按下就离开沉浸视图；为假时这次按下只收掉场景里的一层 */
  readonly exits: boolean;
  readonly onClick: () => void;
}

function ExitKey({ label, exits, onClick }: ExitKeyProps) {
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  return (
    <Tooltip content={label} keys={keyHint([{ key: 'Escape' }])} relationship="label">
      <Button
        appearance="subtle"
        shape="circular"
        className={mergeClasses(controls.icon, classes.round)}
        icon={<ArrowMinimize20Regular />}
        aria-keyshortcuts="Escape"
        data-immersive-exit={exits || undefined}
        onClick={onClick}
      />
    </Tooltip>
  );
}

/**
 * 控件层：左边是浏览面板键与场景自己的键的挂载点，右边是场景的键、设置键与退出键，最上面是编辑面板的挂载点。
 * 编辑时两边的键淡出、不接指针与焦点，设置键由面板的展开动画藏起。键与主窗导航行的同一种，
 * 离顶 20（窗高不到 466 时 12）、离左右 32。退出键与按 Esc 一样是离开这一页，图标与播放栏封面上进入这一页的「展开」成对。
 * 整层自己不接指针，只有键接，免得挡住场景里的件
 */
export function ImmersiveControls({
  shell,
  shown,
  editing = false,
  escape = null,
  onFocusWithin,
  slotRefs,
}: ImmersiveControlsProps) {
  const t = useAtomValueRawSync(translateAtom);
  // 只有键盘带来的焦点算：鼠标点过的键会一直留着焦点，算上的话控件层与光标就再也不藏了
  // 焦点在层里的两颗键之间移动时不算离开
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target.matches(':focus-visible')) onFocusWithin(true);
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node && event.currentTarget.contains(next))) onFocusWithin(false);
  };
  return (
    <div
      className={styles.controls}
      data-immersive-controls
      data-hidden={!shown || undefined}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <div className={styles.leading} data-away={editing || undefined} inert={editing}>
        <BrowseKey />
        <div ref={slotRefs?.views} className={styles.viewsSlot} />
      </div>
      <div className={styles.corner}>
        <div
          ref={slotRefs?.corner}
          className={styles.viewsSlot}
          data-away={editing || undefined}
          inert={editing}
        />
        <SettingsKey editing={editing} />
        <NavKeyTray round data-away={editing || undefined} inert={editing}>
          <ExitKey
            label={escape?.label ?? t('immersive.exit')}
            exits={!escape}
            onClick={() => (escape ? escape.run() : shell?.leave())}
          />
        </NavKeyTray>
      </div>
      <div ref={slotRefs?.edit} className={styles.editSlot} />
    </div>
  );
}
