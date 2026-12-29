import type { Atom } from 'jotai/vanilla';
import { choiceCodec, defineLocalPref, ON_OFF } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';

/** Coverflow 的样式：平面封面，以及螺旋阶梯与横排书架两种 CD 盒排列 */
export const STYLES = ['flat', 'stairs', 'shelf'] as const;
export type CoverflowStyle = (typeof STYLES)[number];

/** CD 盒的排列方式 */
export type Arrangement = Exclude<CoverflowStyle, 'flat'>;

/** Coverflow 显示的内容：队列中的曲目，或媒体库的专辑 */
export const CONTENTS = ['queue', 'albums'] as const;
export type CoverflowContent = (typeof CONTENTS)[number];

/** 专辑状态可用的排序字段，取值与专辑页相同，排序方向由字段决定 */
export const SHELF_SORTS = ['albumArtist', 'name', 'year', 'added', 'lastPlayed'] as const;
export type ShelfSort = (typeof SHELF_SORTS)[number];

const contentPref = defineLocalPref<CoverflowContent>({
  key: 'default-theme.immersive.coverflow.content.v1',
  fallback: 'queue',
  ...choiceCodec(CONTENTS),
});

const shelfSortPref = defineLocalPref<ShelfSort>({
  key: 'default-theme.immersive.coverflow.albumSort.v1',
  fallback: 'albumArtist',
  ...choiceCodec(SHELF_SORTS),
});

const stylePref = defineLocalPref<CoverflowStyle>({
  key: 'default-theme.immersive.coverflow.style.v1',
  fallback: 'flat',
  ...choiceCodec(STYLES),
});

const mirrorPref = defineLocalPref<boolean>({
  key: 'default-theme.immersive.coverflow.mirror.v1',
  fallback: false,
  ...ON_OFF,
});

const groovePref = defineLocalPref<boolean>({
  key: 'default-theme.immersive.coverflow.groove.v1',
  fallback: true,
  ...ON_OFF,
});

const spinPref = defineLocalPref<boolean>({
  key: 'default-theme.immersive.coverflow.spin.v1',
  fallback: true,
  ...ON_OFF,
});

const axisPref = defineLocalPref<boolean>({
  key: 'default-theme.immersive.coverflow.axis.v1',
  fallback: true,
  ...ON_OFF,
});

/** 当前内容，保存在本机，缺省为队列 */
export const contentAtom: Atom<CoverflowContent> = contentPref.atom;
/** 专辑状态的排序字段，保存在本机，缺省为专辑艺人。与专辑页的排序分别保存 */
export const shelfSortAtom: Atom<ShelfSort> = shelfSortPref.atom;
/** 当前样式，保存在本机，缺省为平面封面 */
export const styleAtom: Atom<CoverflowStyle> = stylePref.atom;
/** CD 盒的队形是否左右镜像，镜像时侧栏在左侧，缺省关闭 */
export const mirrorAtom: Atom<boolean> = mirrorPref.atom;
/** 是否开启随拍律动，由三种样式共用，缺省开启 */
export const grooveAtom: Atom<boolean> = groovePref.atom;
/** 正在播放的 CD 盒是否在播放时转动碟片，缺省开启 */
export const spinAtom: Atom<boolean> = spinPref.atom;
/** 专辑状态是否显示时间轴，缺省显示 */
export const axisAtom: Atom<boolean> = axisPref.atom;

/** 将内容、专辑排序、样式、镜像、律动、碟片转动与时间轴的设置读入 store。调用之前，各项均为缺省值 */
export function loadStyle(store: Store): void {
  contentPref.load(store);
  shelfSortPref.load(store);
  stylePref.load(store);
  mirrorPref.load(store);
  groovePref.load(store);
  spinPref.load(store);
  axisPref.load(store);
}

export function setContent(store: Store, next: CoverflowContent): void {
  contentPref.set(store, next);
}

export function setShelfSort(store: Store, next: ShelfSort): void {
  shelfSortPref.set(store, next);
}

export function setStyle(store: Store, next: CoverflowStyle): void {
  stylePref.set(store, next);
}

export function setMirror(store: Store, next: boolean): void {
  mirrorPref.set(store, next);
}

export function setGroove(store: Store, next: boolean): void {
  groovePref.set(store, next);
}

export function setSpin(store: Store, next: boolean): void {
  spinPref.set(store, next);
}

export function setAxis(store: Store, next: boolean): void {
  axisPref.set(store, next);
}
