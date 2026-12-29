import type { Atom } from 'jotai/vanilla';
import { choiceCodec, defineLocalPref, storedRecord, type PrefStorage } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';

/** 封面态的两种排法：`framed` 封面在上、信息与控制在下；`bleed` 封面铺满窗口，信息与控制悬停时叠在上面 */
const COVER_FORMS = ['framed', 'bleed'] as const;
export type MiniCoverForm = (typeof COVER_FORMS)[number];
/** `panel` 是展开：下面与紧凑态相同，上面多出歌词或队列 */
const FORMS = ['compact', 'panel', ...COVER_FORMS] as const;
export type MiniPlayerForm = (typeof FORMS)[number];
/** 展开后上面显示的一页，`history` 是播放历史 */
const MINI_PAGES = ['lyrics', 'queue', 'history'] as const;
export type MiniPage = (typeof MINI_PAGES)[number];
/** 进入迷你播放器时用哪种形态：`last` 是上次离开时的，`cover` 是上次用的封面态 */
export const MINI_STARTS = ['last', 'compact', 'panel', 'cover'] as const;
export type MiniStart = (typeof MINI_STARTS)[number];

const formPref = defineLocalPref<MiniPlayerForm>({
  key: 'default-theme.mini-form.v1',
  fallback: 'compact',
  ...choiceCodec(FORMS),
});
const coverFormPref = defineLocalPref<MiniCoverForm>({
  key: 'default-theme.mini-cover.v1',
  fallback: 'framed',
  ...choiceCodec(COVER_FORMS),
});
/** 上次用的封面态，展开封面时回到这一种 */
export const miniCoverFormAtom: Atom<MiniCoverForm> = coverFormPref.atom;

const panelOriginPref = defineLocalPref<Exclude<MiniPlayerForm, 'panel'>>({
  key: 'default-theme.mini-panel-origin.v1',
  fallback: 'compact',
  ...choiceCodec(['compact', ...COVER_FORMS] as const),
});
/** 展开歌词与队列之前的形态，收起时回到这一种 */
export const miniPanelOriginAtom = panelOriginPref.atom;

const pagePref = defineLocalPref<MiniPage>({
  key: 'default-theme.mini-page.v1',
  fallback: 'lyrics',
  ...choiceCodec(MINI_PAGES),
});
export const miniPageAtom: Atom<MiniPage> = pagePref.atom;

export interface MiniPlayerOptions {
  readonly start: MiniStart;
  /** 进入时置顶。为假时沿用主窗口此刻的状态 */
  readonly pin: boolean;
  /** 背景光随节拍亮起。关掉后不为它分析整轨 */
  readonly glow: boolean;
}

export const MINI_PLAYER_OPTIONS_KEY = 'default-theme.mini-player.v1';

const DEFAULTS: MiniPlayerOptions = { start: 'last', pin: false, glow: true };

const optionsPref = defineLocalPref<MiniPlayerOptions>({
  key: MINI_PLAYER_OPTIONS_KEY,
  fallback: DEFAULTS,
  parse(raw) {
    const { start, pin, glow } = storedRecord(raw);
    // 认不出的一项只那一项回到缺省
    return {
      start: MINI_STARTS.find((value) => value === start) ?? DEFAULTS.start,
      pin: typeof pin === 'boolean' ? pin : DEFAULTS.pin,
      glow: typeof glow === 'boolean' ? glow : DEFAULTS.glow,
    };
  },
  format: (value) => JSON.stringify(value),
});
export const miniPlayerOptionsAtom: Atom<MiniPlayerOptions> = optionsPref.atom;

/** 改一部分选项并记住 */
export function chooseMiniPlayerOptions(
  store: Store,
  patch: Partial<MiniPlayerOptions>,
  storage?: PrefStorage | null,
): void {
  optionsPref.set(store, { ...store.get(optionsPref.atom), ...patch }, storage);
}

export function loadMiniPlayerPrefs(store: Store, storage?: PrefStorage | null): void {
  for (const pref of [formPref, coverFormPref, panelOriginPref, pagePref, optionsPref])
    pref.load(store, storage);
}

/** `from` 是换过来之前的形态 */
export function rememberMiniForm(
  store: Store,
  form: MiniPlayerForm,
  from: MiniPlayerForm,
  storage?: PrefStorage | null,
): void {
  formPref.set(store, form, storage);
  if (form === 'framed' || form === 'bleed') coverFormPref.set(store, form, storage);
  if (form === 'panel' && from !== 'panel') panelOriginPref.set(store, from, storage);
}

export function rememberMiniPage(store: Store, page: MiniPage, storage?: PrefStorage | null): void {
  pagePref.set(store, page, storage);
}

/** 按选项算出进入时的形态 */
export function miniStartForm(store: Store): MiniPlayerForm {
  const { start } = store.get(optionsPref.atom);
  if (start === 'last') return store.get(formPref.atom);
  return start === 'cover' ? store.get(coverFormPref.atom) : start;
}
