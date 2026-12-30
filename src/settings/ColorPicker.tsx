import {
  Button,
  ColorArea,
  ColorPicker as FluentColorPicker,
  ColorSlider,
  Input,
  PopoverTrigger,
  SwatchPicker,
  makeStyles,
  renderSwatchPickerGrid,
  type ColorPickerProps as FluentColorPickerProps,
} from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import {
  argbFromHex,
  argbFromRgb,
  blueFromArgb,
  greenFromArgb,
  hexFromArgb,
  redFromArgb,
} from '@material/material-color-utilities';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { Popover } from '../motion/Surfaces.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { KeyPopoverSurface } from '../theme/PopoverSurface.tsx';
import styles from './ColorPicker.module.css';

type Hsv = NonNullable<FluentColorPickerProps['color']>;

const HEX = /^#[0-9a-f]{6}$/i;
const SWATCH_COLUMNS = 5;
const useStyles = makeStyles({
  // 取色区缺省最小 300×300，宽于浮层；改为随浮层宽度
  area: { minWidth: 0, minHeight: 0, width: '100%', height: '160px' },
  input: { width: '100%', minWidth: 0 },
});

/** h 取 0–360，s、v 取 0–1，与 Fluent 取色件一致 */
function hsvFromHex(hex: string): Hsv {
  const argb = argbFromHex(hex);
  const [r, g, b] = [redFromArgb(argb), greenFromArgb(argb), blueFromArgb(argb)].map(
    (channel) => channel / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  let h = 0;
  if (range > 0) {
    if (max === r) h = ((g - b) / range + 6) % 6;
    else if (max === g) h = (b - r) / range + 2;
    else h = (r - g) / range + 4;
  }
  return { h: h * 60, s: max > 0 ? range / max : 0, v: max };
}

function hexFromHsv({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return hexFromArgb(argbFromRgb(channel(5), channel(3), channel(1)));
}

export interface ColorPickerProps {
  /** 当前颜色，`#rrggbb` */
  readonly value: string;
  /** 键与浮层的无障碍名 */
  readonly label: string;
  /** 预设色板，`#rrggbb` */
  readonly colors: readonly string[];
  /** 颜色改变时调用，参数为小写 `#rrggbb`。拖动取色区或色相条时每一步都会调用 */
  onChange(color: string): void;
}

/**
 * 取色键：显示当前颜色，点开后可从预设色板、取色区与色相条或十六进制输入框选色。输入框的内容不是完整颜色时
 * 不调用 `onChange`，失去焦点后恢复为当前颜色
 */
export function ColorPicker({ value, label, colors, onChange }: ColorPickerProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const [draft, setDraft] = useState(value);
  const [hsv, setHsv] = useState(() => hsvFromHex(value));
  useEffect(() => {
    setDraft(value);
    // 新值与取色区当前颜色相同时保留原 HSV：饱和度或亮度为 0 时十六进制不含色相，重新换算会把色相条重置到 0
    setHsv((current) =>
      hexFromHsv(current) === value.toLowerCase() ? current : hsvFromHex(value),
    );
  }, [value]);
  return (
    <Popover positioning="below-end">
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content={label} relationship="label">
          <Button
            appearance="subtle"
            className={viewControls.icon}
            icon={<span className={styles.preview} style={{ backgroundColor: value }} />}
          />
        </Tooltip>
      </PopoverTrigger>
      <KeyPopoverSurface aria-label={label}>
        <div className={styles.picker}>
          <SwatchPicker
            layout="grid"
            shape="circular"
            size="large"
            aria-label={t('settings.accentPalette')}
            selectedValue={value.toLowerCase()}
            onSelectionChange={(_, data) => onChange(data.selectedValue)}
          >
            {renderSwatchPickerGrid({
              items: colors.map((color) => ({
                value: color.toLowerCase(),
                color,
                'aria-label': color,
              })),
              columnCount: SWATCH_COLUMNS,
            })}
          </SwatchPicker>
          <FluentColorPicker
            color={hsv}
            onColorChange={(_, data) => {
              setHsv(data.color);
              onChange(hexFromHsv(data.color));
            }}
          >
            <ColorArea
              className={classes.area}
              inputX={{ 'aria-label': t('settings.colorSaturation') }}
              inputY={{ 'aria-label': t('settings.colorBrightness') }}
            />
            <ColorSlider aria-label={t('settings.colorHue')} />
          </FluentColorPicker>
          <Input
            className={classes.input}
            value={draft}
            aria-label={t('settings.accentHex')}
            aria-invalid={!HEX.test(draft)}
            onChange={(_, data) => {
              setDraft(data.value);
              if (HEX.test(data.value)) onChange(data.value.toLowerCase());
            }}
            onBlur={() => setDraft(value)}
          />
        </div>
      </KeyPopoverSurface>
    </Popover>
  );
}
