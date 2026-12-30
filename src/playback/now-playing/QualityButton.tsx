import {
  Button,
  MenuDivider,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  Spinner,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
  type MenuProps,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { MENU_SURFACE_MOTION } from '../../motion/MenuMotion.tsx';
import { Menu } from '../../motion/Surfaces.tsx';
import { MUSIC_QUALITIES } from '../../server/musicObjects.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { roleVar } from '../../theme/roles.ts';
import { platformName, tierName } from '../musicPlatforms.ts';
import { musicStatusKey } from '../musicStatus.ts';
import { useService } from '../../kit/useService.ts';
import { formatBadge, isHiRes } from '../../track/trackFormat.ts';
import { useQualityMenu } from './qualityMenu.ts';
import { MixOption, QualityHead, QualityTier } from './QualityMenuParts.tsx';
import { SourceBadge } from './SourceBadge.tsx';

const GROUP = 'quality';

/** 菜单头上的徽章压住键上的那枚：头的内边距（`QualityMenuParts.module.css`）减去键自己的 */
const COVER = {
  position: 'below',
  align: 'start',
  offset: { mainAxis: -12, crossAxis: -12 },
} as const;

const useStyles = makeStyles({
  // 边框与文字由里面的格式标记画，按钮自己只画悬停、按下的底
  root: {
    // 与 `FormatBadge` 的小号一致：曲名放不下时先收规格文字
    flex: '0 9999 auto',
    minWidth: 'min-content',
    // 平台徽章比本地的格式标记高一档，正好是曲名的行高
    height: '20px',
    columnGap: tokens.spacingHorizontalXXS,
    // 内外边距都取 4：125% 等缩放下是整数个设备像素，徽章与菜单里的那枚画得一样，展开时换过去不跳
    padding: `0 ${tokens.spacingHorizontalXS}`,
    marginInlineStart: `calc(-1 * ${tokens.spacingHorizontalXS})`,
    ...shorthands.borderStyle('none'),
    borderRadius: tokens.borderRadiusMedium,
    color: roleVar('text-secondary'),
  },
  // 沉浸视图里曲名大，标记用大一档的
  large: { flex: 'none', height: '24px' },
  // 切换途中边框、文字与转圈换强调色
  switching: {
    '--format-badge-line': tokens.colorBrandStroke1,
    '--format-badge-text': tokens.colorBrandForeground1,
    '&, &:hover, &:active, &:hover:active': { color: tokens.colorBrandForeground1 },
  },
  icon: {
    width: '12px',
    height: '12px',
    fontSize: '12px',
    marginLeft: 0,
  },
  // Fluent 最小的转圈是 16，与徽章的字放在一起偏大，缩到 12
  spinner: { width: '12px', height: '12px' },
  surface: { boxSizing: 'border-box', minWidth: '256px' },
});

export interface QualityButtonProps {
  /** 这一行此刻写的曲目；不是在线曲目时不出 */
  readonly track: Track | null;
  /** `large` 给沉浸视图里的大字，缺省与播放栏同一档 */
  readonly size?: 'default' | 'large';
  /** 为假时标记只留编码框，见 `FormatBadge` */
  readonly showDetail?: boolean;
  /** 为真时 Apple 的音质写短名称，见 `SourceBadge` */
  readonly shortName?: boolean;
  /** 写在标记按钮上的属性，宿主用它找键、交接焦点 */
  readonly keyAttributes?: Readonly<Record<string, string>>;
  /** 写在音质菜单浮层上的属性，宿主用它认出这是哪个键的浮层 */
  readonly surfaceAttributes?: Readonly<Record<string, string>>;
}

/**
 * 在线曲目的音质标记：按平台画的徽章（`SourceBadge`），点开是音质菜单，选另一档就从当前位置
 * 换成那一档接着播。编码还没读出时写请求的档位，补全的写「补全」。切换途中写目标档位、换强调色，
 * 后面加转圈。悬停写平台与编码
 */
export function QualityButton({
  track,
  size = 'default',
  showDetail = true,
  shortName = false,
  keyAttributes,
  surfaceAttributes,
}: QualityButtonProps) {
  const t = useAtomValueRawSync(translateAtom);
  const menu = useQualityMenu(track);
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const status = useService(musicStatusKey);
  // 打开时重读来源状态：会员状态可能在取地址时刚由来源包更新
  useEffect(() => {
    if (open) status.refresh();
  }, [open, status]);
  // 菜单打开时焦点缺省落在第一项，改到正在播放的那一档
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  if (!track || !menu) return null;

  const format = menu.switching || menu.unblocked ? null : formatBadge(menu.track, menu.reading);
  const shown = format
    ? [
        menu.mix?.badge ?? format.codec,
        isHiRes(menu.track, menu.reading) && 'Hi-Res',
        format.detail,
        menu.mix?.notice,
      ]
        .filter(Boolean)
        .join(' ')
    : menu.badge;

  const onCheckedValueChange: MenuProps['onCheckedValueChange'] = (_, data) => {
    const picked = MUSIC_QUALITIES.find((quality) => quality === data.checkedItems[0]);
    const spatial = menu.mix?.choices.find((choice) => choice.mix === data.checkedItems[0]);
    if (picked) menu.pick(picked);
    else if (spatial) menu.pick(spatial.mix);
  };
  const button = (
    <Button
      appearance="subtle"
      className={mergeClasses(
        viewControls.icon,
        classes.root,
        size === 'large' && classes.large,
        menu.switching && classes.switching,
      )}
      icon={
        menu.switching
          ? {
              children: <Spinner size="extra-tiny" spinner={{ className: classes.spinner }} />,
              className: classes.icon,
            }
          : undefined
      }
      iconPosition="after"
      aria-label={t('online.qualityButton', { quality: shown })}
      data-quality-badge
      data-switching={menu.switching || undefined}
      {...keyAttributes}
    >
      <SourceBadge
        track={menu.track}
        menu={menu}
        size={size === 'large' ? 'medium' : 'small'}
        showDetail={showDetail}
        shortName={shortName}
        label={format ? undefined : menu.badge}
      />
    </Button>
  );
  return (
    <Menu
      open={open}
      onOpenChange={(_, data) => setOpen(data.open)}
      checkedValues={{ [GROUP]: menu.selected ? [menu.selected] : [] }}
      onCheckedValueChange={onCheckedValueChange}
      surfaceMotion={MENU_SURFACE_MOTION}
      origin="trigger"
      positioning={COVER}
    >
      <MenuTrigger disableButtonEnhancement>
        <Tooltip
          content={
            menu.unblocked
              ? t('online.unblockedPlaying')
              : `${platformName(t, menu.platform)} ${shown}`
          }
          relationship="description"
        >
          {button}
        </Tooltip>
      </MenuTrigger>
      <MenuSurface className={classes.surface} {...surfaceAttributes}>
        <MenuList ref={list} aria-label={t('online.quality')}>
          <QualityHead
            menu={menu}
            size={size === 'large' ? 'medium' : 'small'}
            onClick={() => setOpen(false)}
          />
          <MenuDivider />
          {menu.choices.map((choice) => (
            <MenuItemRadio
              key={choice.quality}
              name={GROUP}
              value={choice.quality}
              disabled={choice.disabled}
              secondaryContent={choice.detail}
              data-quality={choice.quality}
            >
              <QualityTier menu={menu} choice={choice} />
            </MenuItemRadio>
          ))}
          {menu.mix && (
            <MenuGroup>
              <MenuDivider />
              <MenuGroupHeader>{t('online.mix.section')}</MenuGroupHeader>
              {menu.mix.choices.map((choice) => (
                <ReasonTooltip key={choice.mix} reason={choice.reason}>
                  <MenuItemRadio
                    name={GROUP}
                    value={choice.mix}
                    disabled={!!choice.reason}
                    secondaryContent={choice.detail}
                    data-mix={choice.mix}
                  >
                    <MixOption choice={choice} />
                  </MenuItemRadio>
                </ReasonTooltip>
              ))}
              {menu.mix.requested && (
                <MenuItem
                  secondaryContent={tierName(menu.platform, menu.mix.fallback)}
                  onClick={() => menu.pick('stereo')}
                  data-mix="stereo"
                >
                  {t('online.mix.off')}
                </MenuItem>
              )}
            </MenuGroup>
          )}
          {menu.nextDefault && (
            <>
              <MenuDivider />
              <MenuItem onClick={menu.setDefault}>
                {t('online.setDefaultQuality', { quality: menu.nextDefault.name })}
              </MenuItem>
            </>
          )}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}
