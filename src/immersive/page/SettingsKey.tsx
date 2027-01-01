import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Options20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { useService } from '../../kit/useService.ts';
import { useSuppressibleTip } from '../../kit/useSuppressibleTip.ts';
import { lyricsDisplayKey } from '../../lyrics/lyricsDisplay.ts';
import { lyricsMotionKey } from '../../lyrics/lyricsMotion.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { enterEdit } from './editSession.ts';

/**
 * 右上角 Esc 左边的键：进入设置的编辑，编辑面板由它展开（`EditPanel.tsx`），关闭时缩回来
 *
 * 沉浸相关的设置（布局与它的可调项、背景、性能）都在编辑里，歌词的时间校正、缩放与对齐另有歌词工具键。两种场景都有这颗键。
 * 编辑时面板盖在它上面，它由展开动画藏起，不能和别的键一起淡出：缩回时要量它的位置
 */
export function SettingsKey({ editing }: { readonly editing: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const display = useService(lyricsDisplayKey);
  const motion = useService(lyricsMotionKey);
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  // 面板收起后指针可能还停在这颗键上，浏览器会当作刚移进来而弹出提示，随后的 Esc 只收提示、离不开视图。
  // 指针真的动过、或键盘走到这颗键上，才再出提示
  const [quiet, setQuiet] = useState(false);
  const tip = useSuppressibleTip(quiet);
  const wake = () => {
    if (!editing) setQuiet(false);
  };
  return (
    <NavKeyTray round inert={editing}>
      <Tooltip
        content={t('immersive.settings')}
        relationship="label"
        visible={tip.visible}
        onVisibleChange={tip.onVisibleChange}
      >
        <Button
          appearance="subtle"
          shape="circular"
          className={mergeClasses(controls.icon, classes.round)}
          icon={<Options20Regular />}
          data-settings-key
          onClick={(event) => {
            // 面板收起时把焦点还给展开前的元素，还给这颗键同样会弹出提示
            event.currentTarget.blur();
            setQuiet(true);
            enterEdit(store, { display, motion });
          }}
          onPointerMove={wake}
          onFocus={wake}
        />
      </Tooltip>
    </NavKeyTray>
  );
}
