import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  ChevronLeft20Regular,
  ChevronRight20Regular,
  ZoomIn20Regular,
  ZoomOut20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { CSSProperties } from 'react';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { translateAtom } from '../../i18n/locale.ts';
import { durationVar } from '../../motion/timing.ts';
import { roleVar } from '../../theme/roles.ts';
import { ACRYLIC_FILTER, ACRYLIC_SHADOW, ACRYLIC_SOLID_FILL } from '../scene/acrylic.ts';

const ENABLED = '&:not(:disabled):not([aria-disabled="true"])';
const layer = (color: string) => `linear-gradient(${color}, ${color})`;
const HOVER = layer(roleVar('state-hover'));
const PRESSED = layer(roleVar('state-pressed'));

// 这些按键会显示在白色纸面上，因此采用接近不透明的中性底色，不透出背景
const useStyles = makeStyles({
  pill: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalXXS,
    boxSizing: 'border-box',
    height: '44px',
    paddingInline: tokens.spacingHorizontalXS,
    borderRadius: tokens.borderRadiusCircular,
    color: roleVar('text-primary'),
    backgroundColor: ACRYLIC_SOLID_FILL,
    boxShadow: ACRYLIC_SHADOW,
    backdropFilter: ACRYLIC_FILTER,
    fontVariantNumeric: 'tabular-nums',
    transitionProperty: 'opacity',
    transitionDuration: durationVar('fast'),
    transitionTimingFunction: tokens.curveLinear,
  },
  away: {
    opacity: 0,
    pointerEvents: 'none',
  },
  key: {
    minWidth: '36px',
    width: '36px',
    height: '36px',
    padding: '0',
    borderRadius: tokens.borderRadiusCircular,
    '@media (forced-colors: none)': {
      color: roleVar('text-primary'),
      backgroundColor: 'transparent',
      [ENABLED]: {
        ':hover': {
          color: roleVar('text-primary'),
          backgroundColor: 'transparent',
          backgroundImage: HOVER,
        },
        ':active': {
          color: roleVar('text-primary'),
          backgroundColor: 'transparent',
          backgroundImage: PRESSED,
        },
        ':hover:active,:active:focus-visible': {
          color: roleVar('text-primary'),
          backgroundColor: 'transparent',
          backgroundImage: PRESSED,
        },
      },
    },
  },
  value: {
    width: 'auto',
    minWidth: '64px',
    paddingInline: tokens.spacingHorizontalS,
    fontWeight: tokens.fontWeightRegular,
  },
  label: {
    minWidth: '76px',
    textAlign: 'center',
  },
  map: {
    padding: tokens.spacingHorizontalS,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: ACRYLIC_SOLID_FILL,
    boxShadow: ACRYLIC_SHADOW,
  },
});

/** 小地图的背景样式，与按键相同 */
export function useMapSurface(): string {
  return useStyles().map;
}

export interface ZoomKeysProps {
  readonly zoom: number;
  readonly max: number;
  /** 是否隐藏并停用。歌词本尚未落定或正在放回时为 true */
  readonly away: boolean;
  readonly onZoom: (zoom: number) => void;
}

/** 每次缩放的倍数 */
export const ZOOM_STEP = 1.25;

/** 缩小、恢复为适应窗口与放大。中间的按键显示当前比例，适应窗口时显示「适应」 */
export function ZoomKeys({ zoom, max, away, onZoom }: ZoomKeysProps) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const zoomed = zoom > 1.001;
  return (
    <div className={mergeClasses(classes.pill, away && classes.away)} data-booklet-control>
      <Tooltip content={t('immersive.jewelCase.zoomOut')} relationship="label">
        <Button
          appearance="transparent"
          shape="circular"
          className={classes.key}
          icon={<ZoomOut20Regular />}
          disabled={!zoomed}
          onClick={() => onZoom(zoom / ZOOM_STEP)}
        />
      </Tooltip>
      <Tooltip content={t('immersive.jewelCase.zoomFit')} relationship="label">
        <Button
          appearance="transparent"
          shape="circular"
          className={mergeClasses(classes.key, classes.value)}
          onClick={() => onZoom(1)}
        >
          {zoomed ? `${Math.round(zoom * 100)}%` : t('immersive.jewelCase.zoomFitShort')}
        </Button>
      </Tooltip>
      <Tooltip content={t('immersive.jewelCase.zoomIn')} relationship="label">
        <Button
          appearance="transparent"
          shape="circular"
          className={classes.key}
          icon={<ZoomIn20Regular />}
          disabled={zoom >= max}
          onClick={() => onZoom(zoom * ZOOM_STEP)}
        />
      </Tooltip>
    </div>
  );
}

export interface PagerProps {
  readonly label: string;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly away: boolean;
  readonly className: string;
  readonly style: CSSProperties;
  readonly onStep: (delta: number) => void;
}

/** 上一页、页码、下一页 */
export function Pager({ label, canPrevious, canNext, away, className, style, onStep }: PagerProps) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  return (
    <div
      className={mergeClasses(className, classes.pill, away && classes.away)}
      style={style}
      data-booklet-control
    >
      <Tooltip content={t('immersive.jewelCase.previousPage')} relationship="label">
        <Button
          appearance="transparent"
          shape="circular"
          className={classes.key}
          icon={<ChevronLeft20Regular />}
          disabled={!canPrevious}
          onClick={() => onStep(-1)}
        />
      </Tooltip>
      <span className={classes.label}>{label}</span>
      <Tooltip content={t('immersive.jewelCase.nextPage')} relationship="label">
        <Button
          appearance="transparent"
          shape="circular"
          className={classes.key}
          icon={<ChevronRight20Regular />}
          disabled={!canNext}
          onClick={() => onStep(1)}
        />
      </Tooltip>
    </div>
  );
}
