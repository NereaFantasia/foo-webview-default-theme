import {
  Button,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { Hd16Regular, Hd20Regular } from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, type ReactElement } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { Menu } from '../motion/Surfaces.tsx';
import type { MusicVideoTier } from '../server/musicVideo.ts';
import { MenuSurface } from '../theme/MenuSurface.tsx';
import type { VideoService } from './videoService.ts';
import { VideoOsdContext } from './VideoOsd.tsx';

const LOCKS = {
  login: 'videoInfo.lockedLogin',
  vip: 'videoInfo.lockedVip',
  codec: 'videoInfo.lockedCodec',
  unavailable: 'videoInfo.lockedUnavailable',
} as const satisfies Record<NonNullable<MusicVideoTier['locked']>, MessageKey>;

const AUTO = 'auto';

const useStyles = makeStyles({
  // 键上写档位时不用 Fluent 的最小宽度；档位名长短不一，超过上限截断，免得撑宽工具条
  label: {
    minWidth: 'auto',
    maxWidth: '88px',
    paddingInline: tokens.spacingHorizontalS,
  },
  text: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
});

/** 档位名的头一段：「1080P 高清」写「1080P」，「4K 超高清」写「4K」；没有空格时是整个名字 */
const shortName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * 画质菜单：「自动」写出正在放的档，放不了的档灰掉并写原因。`children` 是触发它的元素，
 * 「视频选项」里的子菜单与工具条上的键共用这一份条目
 */
function QualityMenu({
  service,
  children,
}: {
  readonly service: VideoService;
  readonly children: ReactElement;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const notify = useContext(VideoOsdContext);
  const { tiers, tier, playingTier } = useAtomValueRawSync(service.state);
  const choose = (value: number | null) =>
    void service.chooseTier(value).then((ok) => {
      if (!ok) notify({ key: 'videoInfo.qualityFailed' });
    });
  return (
    <Menu checkedValues={{ tier: [tier === null ? AUTO : String(tier)] }}>
      <MenuTrigger disableButtonEnhancement>{children}</MenuTrigger>
      <MenuSurface>
        <MenuList>
          <MenuItemRadio name="tier" value={AUTO} onClick={() => choose(null)}>
            {tier === null && playingTier
              ? t('videoInfo.qualityAutoAt', { tier: playingTier.name })
              : t('videoInfo.qualityAuto')}
          </MenuItemRadio>
          {tiers.map((item) => (
            <MenuItemRadio
              key={item.id}
              name="tier"
              value={String(item.id)}
              disabled={item.locked !== null}
              secondaryContent={item.locked && t(LOCKS[item.locked])}
              onClick={() => choose(item.id)}
            >
              {item.name}
            </MenuItemRadio>
          ))}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

function useQuality(service: VideoService, disabled: boolean) {
  const { tiers, playingTier, online, status } = useAtomValueRawSync(service.state);
  // 当前档解不出画面时仍可选低一档，缺少视频地址时才禁用
  const canRetry = online?.platform === 'am' && status === 'ready';
  return { tiers, playingTier, unavailable: disabled && !canRetry };
}

/** 「视频选项」与画面右键菜单里的「画质」子菜单。来源不分档时不出 */
export function QualitySubmenu({
  service,
  disabled,
}: {
  readonly service: VideoService;
  readonly disabled: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { tiers, playingTier, unavailable } = useQuality(service, disabled);
  if (!tiers.length) return null;
  return (
    <QualityMenu service={service}>
      <MenuItem icon={<Hd16Regular />} disabled={unavailable} secondaryContent={playingTier?.name}>
        {t('videoInfo.quality')}
      </MenuItem>
    </QualityMenu>
  );
}

/**
 * 工具条与全窗口控制条上的「画质」键，有两档以上（含放不了的档）时才出。横排时键上写正在放的档的短名，
 * 选了「自动」也写实际的档；竖排或还不知道在放哪一档时只有图标，档位写在提示里
 */
export function QualityButton({
  service,
  disabled,
  vertical = false,
}: {
  readonly service: VideoService;
  readonly disabled: boolean;
  readonly vertical?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const { tiers, playingTier, unavailable } = useQuality(service, disabled);
  if (tiers.length < 2) return null;
  const label = playingTier
    ? t('videoInfo.qualityAt', { tier: playingTier.name })
    : t('videoInfo.quality');
  const text = !vertical && playingTier ? shortName(playingTier.name) : null;
  return (
    <QualityMenu service={service}>
      <Tooltip content={label} relationship="label">
        <Button
          appearance="subtle"
          className={mergeClasses(controls.icon, text !== null && classes.label)}
          icon={text ? undefined : <Hd20Regular />}
          aria-label={label}
          disabled={unavailable}
        >
          {text && <span className={classes.text}>{text}</span>}
        </Button>
      </Tooltip>
    </QualityMenu>
  );
}
