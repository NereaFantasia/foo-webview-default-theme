import { Hct, hexFromArgb } from '@material/material-color-utilities';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CoverVisualContext } from '../../covers/CoverTheme.tsx';
import { miniPlayerOptionsAtom, type MiniPlayerForm } from '../../host/miniPlayerPrefs.ts';
import { useService } from '../../kit/useService.ts';
import { litBeatsKey } from '../../playback/litBeats.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { coverAccentOf, type CoverProfile } from '../../theme/coverPalette.ts';
import type { ColorScheme } from '../../theme/themes.ts';
import styles from './MiniLight.module.css';

/** 取点数。明暗曲线由折线近似，过少会显出折痕 */
const STOPS = 32;
/** 低于此彩度的封面视为黑白，光保持中性 */
const GRAY_CHROMA = 5;
/**
 * 两档的光。`tone` 是底边正中的明度，`power` 是从底色升到它的弯曲程度，越大暗处越长；彩度取封面彩度的
 * `gain` 倍再加 `base`，不超过 `cap`。超出色域时取色域边缘的 `inside` 倍，深色下贴着边缘的蓝与青会发荧光
 */
const LIGHT = {
  dark: { tone: 62, power: 2.15, gain: 1.3, base: 30, cap: 84, inside: 0.88 },
  light: { tone: 80, power: 1.7, gain: 1, base: 18, cap: 62, inside: 1 },
} as const;

/**
 * 随拍亮起的两层，都从底边正中升起，与常驻的光同一个颜色。`haze` 把光抬高，`core` 是贴着底边的亮心
 * `wide` 是横向半径占窗口宽的比例，`tall` 是高度，按常驻的光的高度算；`tone` 是底边与外缘的明度
 */
const GLOW = {
  dark: {
    haze: { wide: 2.1, tall: 1.55, tone: [68, 52], power: 1.9, alpha: 0.86, chroma: 1.15 },
    core: { wide: 0.95, tall: 0.6, tone: [82, 68], power: 1.6, alpha: 0.95, chroma: 1.15 },
  },
  light: {
    haze: { wide: 2.1, tall: 1.6, tone: [82, 93], power: 1.45, alpha: 0.95, chroma: 1.4 },
    core: { wide: 1, tall: 0.7, tone: [77, 85], power: 1.5, alpha: 0.95, chroma: 1.7 },
  },
} as const;

/** 两层各自何时最亮、此后减到 1/e 要多久，毫秒：先是底边亮，光再往上漫开 */
const TIMES = { core: { peak: 40, fall: 150 }, haze: { peak: 105, fall: 235 } } as const;
const ATTACK_MS = { core: 40, haze: 80 } as const;
const TOTAL_MS = 900;
const FILL_MS = 260;
const KEYFRAMES = 30;

type GlowName = keyof typeof TIMES;
/** 亮起后第 `ms` 毫秒的亮度，0 到 1 */
function glowAt(name: GlowName, ms: number): number {
  const { peak, fall } = TIMES[name];
  if (ms < peak) return Math.max(0, 1 - (peak - ms) / ATTACK_MS[name]);
  return Math.exp((peak - ms) / fall) * Math.min(1, (TOTAL_MS - ms) / 200);
}

/** 不写起点：从此刻的亮度接着亮，上一拍没有散尽时不会先暗一下 */
const flashOf = (name: GlowName): Keyframe[] =>
  Array.from({ length: KEYFRAMES }, (_, index) => {
    const offset = (index + 1) / KEYFRAMES;
    return { offset, opacity: glowAt(name, offset * TOTAL_MS) };
  });
const FLASHES = { core: flashOf('core'), haze: flashOf('haze') } as const;
/** 主拍之间的补光，只提亮底边，叠在没有散尽的主光上 */
const FILL = Array.from({ length: 13 }, (_, index) => {
  const ms = (index / 12) * FILL_MS;
  const decay = Math.exp(-Math.max(0, ms - 32) / 70);
  return Math.min(1, ms / 32) * decay * Math.min(1, (FILL_MS - ms) / 45);
});

/** 深色下黄色压暗后呈橄榄绿，转向琥珀 */
function warmed(hue: number): number {
  const off = ((hue - 97 + 540) % 360) - 180;
  return hue - 24 * Math.exp(-((off / 22) ** 2));
}

function colorOf(hue: number, chroma: number, tone: number, inside: number): string {
  const edge = Hct.from(hue, chroma, tone).chroma;
  return hexFromArgb(Hct.from(hue, Math.min(chroma, edge * inside), tone).toInt());
}

/** 光的色相与彩度：由封面的采样换算，黑白封面的彩度为 0 */
function lightColor(profile: CoverProfile | null, scheme: ColorScheme) {
  const { hue = 0, chroma = 0 } = coverAccentOf(profile) ?? {};
  const { gain, base, cap } = LIGHT[scheme];
  return {
    hue: scheme === 'dark' ? warmed(hue) : hue,
    chroma: chroma < GRAY_CHROMA ? 0 : Math.min(cap, base + chroma * gain),
  };
}

/** 浮在光上的键与行的底色明度 */
const KEY_TONE = { dark: 30, light: 88 } as const;

interface KeyTint extends CSSProperties {
  '--mini-tint': string;
}

/** 浮在光上的键与悬停的行取的底色，与光是同一个采样。换曲时沿用上一首的，直到新封面的颜色取到 */
export function useMiniTint(): KeyTint {
  const { url, profile } = useContext(CoverVisualContext);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const pending = url !== '' && profile === null;
  const { hue, chroma } = lightColor(profile, scheme);
  const color = colorOf(hue, chroma, KEY_TONE[scheme], 1);
  const [shown, setShown] = useState(color);
  if (color !== shown && !pending) setShown(color);
  return { '--mini-tint': shown };
}

interface Lights {
  readonly rest: string;
  readonly haze: string;
  readonly core: string;
}

/** 从底边升起的光：同一色相，深色由纯黑、浅色由纯白逐渐升到最亮。左右对称，高度由 `--mini-rise` 给 */
function risingLight(profile: CoverProfile | null, scheme: ColorScheme): Lights {
  const { tone, power, inside } = LIGHT[scheme];
  const { hue: tint, chroma: vivid } = lightColor(profile, scheme);
  const floor = scheme === 'dark' ? 0 : 100;
  const steps = Array.from({ length: STOPS + 1 }, (_, index) => index / STOPS);
  const rest = steps.map((at) => {
    const level = floor + (tone - floor) * (1 - at) ** power;
    return `${colorOf(tint, vivid, level, inside)} ${(at * 100).toFixed(2)}%`;
  });
  const glow = (name: GlowName) => {
    const look = GLOW[scheme][name];
    const [near, far] = look.tone;
    const stops = steps.map((at) => {
      const alpha = look.alpha * (1 - at) ** look.power;
      const color = colorOf(tint, vivid * look.chroma, near + (far - near) * at ** 0.6, inside);
      return `color-mix(in srgb, ${color} ${(alpha * 100).toFixed(2)}%, transparent) ${(at * 100).toFixed(2)}%`;
    });
    return `radial-gradient(${look.wide * 100}% calc(var(--mini-rise) * ${look.tall}) at 50% 100%, ${stops.join(', ')})`;
  };
  return {
    rest: `radial-gradient(230% var(--mini-rise) at 50% 100%, ${rest.join(', ')})`,
    haze: glow('haze'),
    core: glow('core'),
  };
}

interface Layer {
  readonly id: number;
  readonly background: string;
}

/**
 * 迷你播放器的背景。颜色取自封面，没有封面与黑白封面时是中性的灰
 * 换曲时新旧两层交叉淡变，淡完撤掉旧的；新封面的颜色取到之前继续画上一首的
 * 播到拍点时同一种颜色从底边亮起、往上漫开，只动两层的不透明度
 */
export function MiniLight({
  form,
  moving,
}: {
  readonly form: MiniPlayerForm;
  /** 正在进出迷你播放器，窗口比它大 */
  readonly moving: boolean;
}) {
  const { url, profile } = useContext(CoverVisualContext);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  // 铺满时光被封面盖住，不登记拍点，也就不为它分析整轨
  const beating = useAtomValueRawSync(miniPlayerOptionsAtom).glow && form !== 'bleed';
  const beats = useService(litBeatsKey);
  const haze = useRef<HTMLDivElement>(null);
  const core = useRef<HTMLDivElement>(null);
  const pending = url !== '' && profile === null;
  const light = useMemo(() => risingLight(profile, scheme), [profile, scheme]);
  const [layers, setLayers] = useState<readonly Layer[]>([]);
  const [glow, setGlow] = useState(light);
  const current = layers.at(-1);
  if (light.rest !== current?.background && !(pending && current)) {
    const next = { id: current ? current.id + 1 : 0, background: light.rest };
    setLayers(current ? [current, next] : [next]);
    setGlow(light);
  }
  useEffect(() => {
    if (!beating) return;
    return beats.watch((beat) => {
      if (beat.kind === 'main') {
        haze.current?.animate(FLASHES.haze, TOTAL_MS);
        core.current?.animate(FLASHES.core, TOTAL_MS);
        return;
      }
      const gain = 0.24 + 0.3 * beat.strength;
      core.current?.animate(
        { opacity: FILL.map((level) => gain * level) },
        { duration: FILL_MS, composite: 'add' },
      );
    });
  }, [beats, beating]);
  return (
    <div
      className={styles.lights}
      data-form={form}
      data-moving={moving || undefined}
      data-mini-part="light"
      data-mini-fill
      aria-hidden
    >
      {layers.map((layer) => (
        <div
          key={layer.id}
          className={styles.light}
          style={{ background: layer.background }}
          onAnimationEnd={layer === current ? () => setLayers([layer]) : undefined}
        />
      ))}
      <div ref={haze} className={styles.glow} data-glow="haze" style={{ background: glow.haze }} />
      <div ref={core} className={styles.glow} data-glow="core" style={{ background: glow.core }} />
      <div className={styles.grain} />
    </div>
  );
}
