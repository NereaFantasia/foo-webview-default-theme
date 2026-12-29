import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Library20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type FocusEvent } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { useService } from '../../kit/useService.ts';
import { useSuppressibleTip } from '../../kit/useSuppressibleTip.ts';
import { BROWSER_KEYS, browserPanelKey } from '../../nav/browserPanel.ts';
import { keyHint } from '../../nav/commandRegistry.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';

/**
 * 控制层左上角的第一颗键：开关浏览面板
 *
 * 面板开着时是按下态。面板用不了（窗口窄到侧边栏收起、迷你窗口）时不出。面板的点外面收起把这颗键排除在外
 * （`data-browse-key`），免得按下时先收起、随后的单击又把它打开
 *
 * 面板开关之后不出提示，免得提示接走下一次 Esc：那时指针可能还停在键上，收起时焦点也会还给它。
 * 指针重新移上来、或焦点从别处来到这颗键上，才再出
 */
export function BrowseKey() {
  const t = useAtomValueRawSync(translateAtom);
  const browser = useService(browserPanelKey);
  const open = useAtomValueRawSync(browser.open);
  const available = useAtomValueRawSync(browser.available);
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  const [quiet, setQuiet] = useState(false);
  const [last, setLast] = useState(open);
  if (last !== open) {
    setLast(open);
    setQuiet(true);
  }
  const tip = useSuppressibleTip(quiet);
  const onFocus = ({ relatedTarget }: FocusEvent) => {
    const returned =
      relatedTarget instanceof Element && relatedTarget.closest('[data-browser-panel]');
    if (!returned) setQuiet(false);
  };
  if (!available) return null;
  return (
    <NavKeyTray round>
      <Tooltip
        content={t('immersive.browse')}
        keys={keyHint(BROWSER_KEYS.toggle)}
        relationship="label"
        visible={tip.visible}
        onVisibleChange={tip.onVisibleChange}
      >
        <Button
          appearance="subtle"
          shape="circular"
          className={mergeClasses(controls.icon, classes.round)}
          icon={<Library20Regular />}
          aria-pressed={open}
          data-browse-key
          onClick={browser.toggle}
          onPointerEnter={() => setQuiet(false)}
          onFocus={onFocus}
        />
      </Tooltip>
    </NavKeyTray>
  );
}
