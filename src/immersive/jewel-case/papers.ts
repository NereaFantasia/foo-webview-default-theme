import { atom, type Atom } from 'jotai/vanilla';
import { defineLocalPref, ON_OFF } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';

/** 盒子中的三张纸：封面、封面内页（展开后作为曲目表的背景）与封底 */
export const PAPERS = ['cover', 'page', 'back'] as const;
export type Paper = (typeof PAPERS)[number];
/** 各张纸是否显示。隐藏的纸张不绘制，透过盒壁可以看到盒子内部 */
export type PaperShow = Readonly<Record<Paper, boolean>>;

const prefs = {
  cover: defineLocalPref({
    key: 'default-theme.immersive.jewelCase.cover.v1',
    fallback: true,
    ...ON_OFF,
  }),
  page: defineLocalPref({
    key: 'default-theme.immersive.jewelCase.page.v1',
    fallback: true,
    ...ON_OFF,
  }),
  back: defineLocalPref({
    key: 'default-theme.immersive.jewelCase.back.v1',
    fallback: true,
    ...ON_OFF,
  }),
};

/** 各张纸是否显示，保存在本机，缺省全部显示。调用 `loadPaperShow` 之前为缺省值 */
export const paperShowAtom: Atom<PaperShow> = atom((get) => ({
  cover: get(prefs.cover.atom),
  page: get(prefs.page.atom),
  back: get(prefs.back.atom),
}));

/** 将已保存的设置读入 store */
export function loadPaperShow(store: Store): void {
  for (const paper of PAPERS) prefs[paper].load(store);
}

export function showPaper(store: Store, paper: Paper, shown: boolean): void {
  prefs[paper].set(store, shown);
}
