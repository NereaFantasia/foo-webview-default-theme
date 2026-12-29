import {
  Button,
  MenuItem,
  MenuList,
  MenuTrigger,
  PopoverTrigger,
  Slider,
  Switch,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import {
  MoreHorizontal20Regular,
  Search20Regular,
  Settings20Regular,
  TextFont20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { useService } from '../../../kit/useService.ts';
import {
  ViewPanelActions,
  ViewPanelButton,
  ViewPanelSurface,
  ViewSection,
} from '../../../kit/ViewPanel.tsx';
import { lyricsDisplayKey } from '../../../lyrics/lyricsDisplay.ts';
import { Menu, Popover } from '../../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { MenuSurface } from '../../../theme/MenuSurface.tsx';
import { NavKeyTray, useNavKeyStyles } from '../../../kit/NavKeyTray.tsx';

/** 键的下沿离托盘下沿 3，面板再让开 5 */
const PANEL_OFFSET = 8;

const useStyles = makeStyles({
  // 开关行：标签在左，开关靠右；Fluent 给标签与开关各留的 8 往外抵掉，与上下两节对齐
  toggle: {
    justifyContent: 'space-between',
    marginInline: `calc(-1 * ${tokens.spacingHorizontalS})`,
  },
});

/** 歌词页右上角的一块托盘：搜索、显示设置与其余命令 */
export function LyricsTools({
  ready,
  timed,
  disabled,
  onSearch,
  onDetails,
  onTiming,
  onSettings,
  onAutomatic,
  onReload,
  onOpenChange,
}: {
  readonly ready: boolean;
  readonly timed: boolean;
  readonly disabled: boolean;
  onSearch(): void;
  onDetails(): void;
  onTiming(): void;
  onSettings(): void;
  onAutomatic(): void;
  onReload(): void;
  onOpenChange(open: boolean): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(lyricsDisplayKey);
  const display = useAtomValueRawSync(service.display);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const key = mergeClasses(controls.icon, useNavKeyStyles().key);
  // 「歌词设置」会换到设置页，浮层要先自己收起；不收的话它留在歌词栏上，焦点已经走了，Esc 也关不掉
  const [displayOpen, setDisplayOpen] = useState(false);
  const changeDisplayOpen = (open: boolean) => {
    setDisplayOpen(open);
    onOpenChange(open);
  };
  return (
    <NavKeyTray>
      <Tooltip content={t('lyrics.search')} relationship="label">
        <Button
          appearance="subtle"
          shape="circular"
          className={key}
          icon={<Search20Regular />}
          disabled={disabled}
          onClick={onSearch}
        />
      </Tooltip>
      <Popover
        positioning={{ position: 'below', align: 'end', offset: PANEL_OFFSET }}
        trapFocus
        open={displayOpen}
        onOpenChange={(_, data) => changeDisplayOpen(data.open)}
      >
        <PopoverTrigger disableButtonEnhancement>
          <Tooltip content={t('lyrics.displayKey')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={key}
              icon={<TextFont20Regular />}
            />
          </Tooltip>
        </PopoverTrigger>
        <ViewPanelSurface aria-label={t('lyrics.displayKey')} data-right-card-surface>
          <ViewSection label={t('lyrics.fontSize')} value={String(display.fontSize)}>
            <Slider
              aria-label={t('lyrics.fontSize')}
              min={12}
              max={48}
              value={display.fontSize}
              onChange={(_, data) => void service.update({ fontSize: data.value })}
            />
          </ViewSection>
          {(['showTranslation', 'showRomanization'] as const).map((name) => (
            <Switch
              key={name}
              className={classes.toggle}
              label={t(`lyrics.${name}`)}
              labelPosition="before"
              checked={display[name]}
              onChange={(_, data) => void service.update({ [name]: data.checked })}
            />
          ))}
          <ViewPanelActions>
            <ViewPanelButton
              icon={<Settings20Regular />}
              onClick={() => {
                changeDisplayOpen(false);
                onSettings();
              }}
            >
              {t('lyrics.settings')}
            </ViewPanelButton>
          </ViewPanelActions>
        </ViewPanelSurface>
      </Popover>
      <Menu origin="trigger" onOpenChange={(_, data) => onOpenChange(data.open)}>
        <MenuTrigger disableButtonEnhancement>
          <Tooltip content={t('common.more')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={key}
              icon={<MoreHorizontal20Regular />}
            />
          </Tooltip>
        </MenuTrigger>
        <MenuSurface data-right-card-surface>
          <MenuList>
            <MenuItem disabled={!ready} onClick={onDetails}>
              {t('lyrics.details')}
            </MenuItem>
            <MenuItem disabled={!timed} onClick={onTiming}>
              {t('lyrics.timing')}
            </MenuItem>
            <MenuItem disabled={!ready} onClick={onAutomatic}>
              {t('lyrics.restoreAutomatic')}
            </MenuItem>
            <MenuItem onClick={onSettings}>{t('lyrics.settings')}</MenuItem>
            <MenuItem disabled={disabled} onClick={onReload}>
              {t('lyrics.refresh')}
            </MenuItem>
          </MenuList>
        </MenuSurface>
      </Menu>
    </NavKeyTray>
  );
}
