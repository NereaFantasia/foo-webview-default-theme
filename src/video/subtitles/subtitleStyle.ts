import type { Atom } from 'jotai/vanilla';
import { defineLocalPref, recordOf, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { fontWeightOf } from '../../kit/variableFont.ts';
import { fontNameOf } from '../../theme/fontStack.ts';

/** 字号比例，百分数；100 约为画面区高度的 4.5% */
export const SUBTITLE_SIZES = [50, 75, 100, 125, 150, 200] as const;
export const SUBTITLE_EFFECTS = ['none', 'outline', 'shadow'] as const;
export const SUBTITLE_BACKGROUNDS = ['none', 'translucent', 'opaque'] as const;
export const SUBTITLE_POSITIONS = ['bottom', 'top'] as const;

export interface SubtitleStyle {
  readonly size: (typeof SUBTITLE_SIZES)[number];
  readonly effect: (typeof SUBTITLE_EFFECTS)[number];
  readonly background: (typeof SUBTITLE_BACKGROUNDS)[number];
  readonly position: (typeof SUBTITLE_POSITIONS)[number];
  /** 字体的家族名；空串跟随界面字体 */
  readonly font: string;
  /** 可变字体的字重；null 不指定 */
  readonly weight: number | null;
  /** 文字颜色，小写 `#rrggbb`；空串是白色 */
  readonly color: string;
}

const DEFAULT_STYLE: SubtitleStyle = {
  size: 100,
  effect: 'outline',
  background: 'none',
  position: 'bottom',
  font: '',
  weight: null,
  color: '',
};

const HEX = /^#[0-9a-f]{6}$/i;

function pick<T>(choices: readonly T[], value: unknown, fallback: T): T {
  return choices.find((item) => item === value) ?? fallback;
}

// 各项单独校验，认不出的一项按缺省，其余照旧
const pref = defineLocalPref<SubtitleStyle>({
  key: 'default-theme.video-subtitle-style.v1',
  fallback: DEFAULT_STYLE,
  parse(raw) {
    let saved: Readonly<Record<string, unknown>>;
    try {
      saved = recordOf(JSON.parse(raw));
    } catch {
      return undefined;
    }
    return {
      size: pick(SUBTITLE_SIZES, saved['size'], DEFAULT_STYLE.size),
      effect: pick(SUBTITLE_EFFECTS, saved['effect'], DEFAULT_STYLE.effect),
      background: pick(SUBTITLE_BACKGROUNDS, saved['background'], DEFAULT_STYLE.background),
      position: pick(SUBTITLE_POSITIONS, saved['position'], DEFAULT_STYLE.position),
      font: fontNameOf(saved['font']),
      weight: fontWeightOf(saved['weight']),
      color:
        typeof saved['color'] === 'string' && HEX.test(saved['color'])
          ? saved['color'].toLowerCase()
          : DEFAULT_STYLE.color,
    };
  },
  format: (value) => JSON.stringify(value),
});

/** 字幕样式；在设置页或字幕菜单里改了立即生效 */
export const subtitleStyleAtom: Atom<SubtitleStyle> = pref.atom;

export function loadSubtitleStyle(store: Store, storage?: PrefStorage | null): void {
  pref.load(store, storage);
}

export function chooseSubtitleStyle(
  store: Store,
  patch: Partial<SubtitleStyle>,
  storage?: PrefStorage | null,
): void {
  pref.set(store, { ...store.get(pref.atom), ...patch }, storage);
}

/** 各项回到缺省 */
export function resetSubtitleStyle(store: Store, storage?: PrefStorage | null): void {
  pref.set(store, DEFAULT_STYLE, storage);
}
