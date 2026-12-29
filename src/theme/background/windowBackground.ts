import { atom } from 'jotai/vanilla';
import type { DataWriter, DataWriteResult } from '../../kit/dataWrite.ts';
import { defineLocalPref, recordOf, storedRecord, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { colorSchemeAtom } from '../colorScheme.ts';
import type { CoverProfile } from '../coverPalette.ts';
import type { ColorScheme } from '../themes.ts';
import { loadBackgroundAppearance, resetBackgroundAppearance } from './backgroundAppearance.ts';
import { loadFlowSpeed } from './flowSpeed.ts';
import { loadThemeBackground } from './themeBackground.ts';

export const WINDOW_BACKGROUND_KEY = 'default-theme.window-background.v2';
/** v1 的遮罩只作用于封面与图片，且叠在写死的压暗或冲淡之后；回滚的旧版本仍读写它 */
export const WINDOW_BACKGROUND_V1_KEY = 'default-theme.window-background.v1';
export const BACKGROUND_SOURCES = ['material', 'cover', 'palette', 'image'] as const;
export type BackgroundSource = (typeof BACKGROUND_SOURCES)[number];
/**
 * 深浅各一份。遮罩按来源分开存：`shade` 用于封面与图片，0 显示经模糊、饱和度与亮度处理后的原图，100 是纯遮罩色；
 * `paletteShade`、`materialShade` 用于流动色场与系统材质，缺省 0 即不加遮罩
 */
export interface BackgroundParameters {
  readonly shade: number;
  readonly paletteShade: number;
  readonly materialShade: number;
  readonly blur: number;
  readonly content: number;
  readonly inactive: number;
}
export interface BackgroundPreferences {
  readonly source: BackgroundSource;
  readonly imageName: string;
  readonly light: BackgroundParameters;
  readonly dark: BackgroundParameters;
}
export const BACKGROUND_DEFAULTS: BackgroundPreferences = {
  source: 'material',
  imageName: '',
  light: { shade: 87, paletteShade: 0, materialShade: 0, blur: 48, content: 92, inactive: 6 },
  dark: { shade: 88, paletteShade: 0, materialShade: 0, blur: 64, content: 88, inactive: 18 },
};
export const BACKGROUND_LIMITS: Readonly<
  Record<keyof BackgroundParameters, readonly [number, number]>
> = {
  shade: [0, 100],
  paletteShade: [0, 100],
  materialShade: [0, 100],
  blur: [0, 120],
  content: [0, 100],
  inactive: [0, 100],
};
export const backgroundCoverAtom = atom<{
  readonly url: string;
  readonly profile: CoverProfile | null;
  /** `url` 所属曲目的身份，口径同 `trackKeyOf`。没有地址时不设置 */
  readonly key?: string;
}>({
  url: '',
  profile: null,
});
export const backgroundTransportAtom = atom<'pending' | 'playing' | 'paused' | 'stopped'>(
  'pending',
);

const PARAMETER_KEYS: readonly (keyof BackgroundParameters)[] = [
  'shade',
  'paletteShade',
  'materialShade',
  'blur',
  'content',
  'inactive',
];

function parameters(value: unknown, fallback: BackgroundParameters): BackgroundParameters {
  const saved = recordOf(value);
  const result = { ...fallback };
  for (const key of PARAMETER_KEYS) {
    const candidate = saved[key];
    const [min, max] = BACKGROUND_LIMITS[key];
    if (typeof candidate === 'number' && Number.isFinite(candidate))
      result[key] = Math.round(Math.max(min, Math.min(max, candidate)));
  }
  return result;
}

/** 存档逐项校验，只替换不合法的项。存档不是 JSON 对象时整份使用缺省值 */
function parsePreferences(
  raw: string | null,
  defaults: BackgroundPreferences = BACKGROUND_DEFAULTS,
): BackgroundPreferences {
  const saved = storedRecord(raw);
  const name = saved.imageName;
  return {
    source: BACKGROUND_SOURCES.find((entry) => entry === saved.source) ?? 'material',
    imageName: typeof name === 'string' && name.length <= 256 ? name : '',
    light: parameters(saved.light, defaults.light),
    dark: parameters(saved.dark, defaults.dark),
  };
}

const backgroundPref = defineLocalPref<BackgroundPreferences>({
  key: WINDOW_BACKGROUND_KEY,
  fallback: BACKGROUND_DEFAULTS,
  parse: (raw) => parsePreferences(raw),
  format: (value) => JSON.stringify(value),
});

/** v1 的缺省遮罩；v1 存档缺这一项时按它换算 */
const V1_SHADE: Readonly<Record<ColorScheme, number>> = { light: 65, dark: 25 };

/**
 * v1 在遮罩之前先处理原图：深色亮度乘 0.16，浅色原图只留 36% 不透明。并入遮罩后原图的权重是 1 − 遮罩，
 * 按 1 − 新遮罩 = k ×（1 − 旧遮罩）换算，升级后观感不变
 */
const V1_ART_WEIGHT: Readonly<Record<ColorScheme, number>> = { light: 0.36, dark: 0.16 };

function mergedShade(scheme: ColorScheme, saved: unknown): number {
  const value = recordOf(saved).shade;
  const old =
    typeof value === 'number' && Number.isFinite(value)
      ? Math.max(0, Math.min(100, value))
      : V1_SHADE[scheme];
  return Math.round(100 - V1_ART_WEIGHT[scheme] * (100 - old));
}

/** v1 存档换成 v2：封面与图片的遮罩按上式换算；v1 表达不了的两项遮罩取 v2 的现值，没有就取缺省 */
export function migrateV1Background(previous: string, current: string | null): string {
  const legacy = storedRecord(previous);
  const base = parsePreferences(previous);
  const kept = current === null ? BACKGROUND_DEFAULTS : parsePreferences(current);
  const scheme = (key: ColorScheme): BackgroundParameters => ({
    ...base[key],
    shade: mergedShade(key, legacy[key]),
    paletteShade: kept[key].paletteShade,
    materialShade: kept[key].materialShade,
  });
  return JSON.stringify({ ...base, light: scheme('light'), dark: scheme('dark') });
}

/** 在读取偏好之前选源：v1 是最近写过的格式时迁到 v2，v1 被清掉时 v2 也清掉 */
export function migrateWindowBackground(writer: DataWriter): Promise<DataWriteResult<void>> {
  return writer.run(async (scope) => {
    const current = await scope.readLocal(WINDOW_BACKGROUND_KEY);
    const previous = await scope.readLocal(WINDOW_BACKGROUND_V1_KEY);
    const latest = await scope.latestFormat(
      { id: WINDOW_BACKGROUND_KEY, keys: [WINDOW_BACKGROUND_KEY], hasValue: current !== null },
      [
        {
          id: WINDOW_BACKGROUND_V1_KEY,
          keys: [WINDOW_BACKGROUND_V1_KEY],
          hasValue: previous !== null,
        },
      ],
    );
    if (latest.id === WINDOW_BACKGROUND_KEY) return;
    await scope.setLocal(
      WINDOW_BACKGROUND_KEY,
      previous === null ? null : migrateV1Background(previous, current),
    );
  });
}

export const backgroundPreferencesAtom = backgroundPref.atom;
export const backgroundSourceAtom = atom((get) => get(backgroundPref.atom).source);
export const backgroundParametersAtom = atom(
  (get) => get(backgroundPref.atom)[get(colorSchemeAtom)],
);

/** 当前来源用的那一项遮罩 */
export function shadeKeyOf(source: BackgroundSource): 'shade' | 'paletteShade' | 'materialShade' {
  if (source === 'palette') return 'paletteShade';
  return source === 'material' ? 'materialShade' : 'shade';
}

export const backgroundShadeAtom = atom(
  (get) => get(backgroundParametersAtom)[shadeKeyOf(get(backgroundSourceAtom))],
);

/** 遮罩低于这个值时，封面与图片可能压不住直接放在背景上的外壳文字 */
const SHELL_TEXT_GUARD_BELOW = 50;

/**
 * 是否需要外壳文字保底：封面、图片做背景且遮罩低于 50% 时为真。流动色场在输出时就限制了明度，系统材质由宿主
 * 绘制，缺省都不加遮罩，不在此列
 */
export const shellTextGuardAtom = atom((get) => {
  const source = get(backgroundSourceAtom);
  return (
    (source === 'cover' || source === 'image') &&
    get(backgroundParametersAtom).shade < SHELL_TEXT_GUARD_BELOW
  );
});

/** 读取窗口背景的存档，须在首帧之前调用。无法读取或存档损坏时使用缺省材质 */
export function loadWindowBackground(store: Store, storage?: PrefStorage | null): void {
  backgroundPref.load(store, storage);
  loadBackgroundAppearance(store, storage);
  loadThemeBackground(store, storage);
  loadFlowSpeed(store, storage);
}

export function resetBackgroundParameters(
  store: Store,
  scheme: ColorScheme,
  storage?: PrefStorage | null,
): void {
  backgroundPref.set(
    store,
    { ...store.get(backgroundPref.atom), [scheme]: BACKGROUND_DEFAULTS[scheme] },
    storage,
  );
  resetBackgroundAppearance(store, scheme, storage);
}

export function chooseBackgroundSource(
  store: Store,
  source: BackgroundSource,
  storage?: PrefStorage | null,
): void {
  backgroundPref.set(store, { ...store.get(backgroundPref.atom), source }, storage);
}

export function chooseBackgroundParameter(
  store: Store,
  scheme: ColorScheme,
  key: keyof BackgroundParameters,
  value: number,
  storage?: PrefStorage | null,
): void {
  if (!Number.isFinite(value)) return;
  const current = store.get(backgroundPref.atom);
  const [min, max] = BACKGROUND_LIMITS[key];
  backgroundPref.set(
    store,
    {
      ...current,
      [scheme]: { ...current[scheme], [key]: Math.round(Math.max(min, Math.min(max, value))) },
    },
    storage,
  );
}

export function saveBackgroundImageName(
  store: Store,
  imageName: string,
  storage?: PrefStorage | null,
): void {
  backgroundPref.set(store, { ...store.get(backgroundPref.atom), imageName }, storage);
}
