import { isHttpUrl, isRecord, isText } from './musicObjects.ts';

// 平台账号的资料与签到。资料里的文字由来源包按请求的语言写好：各家的叫法只有包知道，页面只管版式

export const MUSIC_ACCOUNT_LOCALES = ['zh-CN', 'en'] as const;
export type MusicAccountLocale = (typeof MUSIC_ACCOUNT_LOCALES)[number];

/** 徽章：图片，或图标字体里的一个字形 */
export type MusicAccountBadge =
  | { readonly kind: 'image'; readonly src: string; readonly label: string }
  | {
      readonly kind: 'glyph';
      /** 字体文件地址，要允许跨源加载 */
      readonly font: string;
      readonly glyph: string;
      readonly label: string;
    };

/** 一段文字；`accent` 段用平台的强调色 */
export interface MusicAccountText {
  readonly text: string;
  readonly accent: boolean;
}

export interface MusicAccountStat {
  readonly label: string;
  readonly value: string;
}

export interface MusicAccountLevel {
  readonly badge: MusicAccountBadge | null;
  readonly title: string | null;
  readonly detail: string | null;
  /** 当前级到下一级；`ratio` 在 0 到 1 之间 */
  readonly progress: { readonly from: string; readonly to: string; readonly ratio: number } | null;
  readonly note: string | null;
}

export type MusicAccountProgress =
  | {
      /** 连签轨道：`reached` 是点亮的节点数，`fill` 是轨道涂色的比例 */
      readonly kind: 'streak';
      readonly nodes: readonly { readonly label: string; readonly tag: string | null }[];
      readonly reached: number;
      readonly fill: number;
    }
  | {
      readonly kind: 'days';
      readonly days: readonly {
        readonly label: string;
        readonly done: boolean;
        readonly today: boolean;
      }[];
    }
  | {
      /** 一项每日奖励：圆里写 `value`，完成时画对勾 */
      readonly kind: 'reward';
      readonly value: string;
      readonly done: boolean;
      readonly caption: string;
      /** `#rrggbb` */
      readonly color: string;
    };

export interface MusicAccountTask {
  /** 签到时交回 `/music/check-in` */
  readonly id: string;
  readonly title: string;
  readonly detail: readonly MusicAccountText[];
  readonly progress: MusicAccountProgress;
  /** 没有按钮时为 null：任务由平台上的日常操作完成 */
  readonly action: {
    readonly label: string;
    readonly doneLabel: string;
    readonly done: boolean;
  } | null;
}

export interface MusicAccountRow {
  readonly label: string;
  readonly detail: string | null;
  readonly value: string | null;
  readonly badge: MusicAccountBadge | null;
  /** 值后面放复制键 */
  readonly copy: boolean;
}

export interface MusicAccountProfile {
  readonly avatar: string | null;
  readonly nickname: string | null;
  /** 卡头说明行：徽章在前，`meta` 在后 */
  readonly badges: readonly MusicAccountBadge[];
  readonly meta: string | null;
  /** `hero` 铺满展开区并渐隐进模糊底，`banner` 是顶部横幅 */
  readonly background: { readonly src: string; readonly layout: 'hero' | 'banner' } | null;
  readonly stats: readonly MusicAccountStat[];
  readonly tags: readonly MusicAccountText[];
  readonly level: MusicAccountLevel | null;
  readonly tasksTitle: string | null;
  readonly tasks: readonly MusicAccountTask[];
  readonly rows: readonly MusicAccountRow[];
}

/** 统计条最多这么多项 */
export const MUSIC_ACCOUNT_STATS = 4;

const LIST_LIMIT = 16;

export function isMusicAccountLocale(value: unknown): value is MusicAccountLocale {
  return MUSIC_ACCOUNT_LOCALES.some((locale) => locale === value);
}

export const isBrandColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/** 页面只加载 https 的图与字体 */
export const isHttpsUrl = (value: unknown): value is string =>
  isHttpUrl(value) && value.startsWith('https:');

const isLabel = (value: unknown): value is string => isText(value, 200);
const nullableLabel = (value: unknown): value is string | null => value === null || isLabel(value);
const isRatio = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 1;

/** 读数组的每一项；有一项读不出、或超过上限时答 null */
function readList<T>(value: unknown, read: (item: unknown) => T | null, limit = LIST_LIMIT) {
  if (!Array.isArray(value) || value.length > limit) return null;
  const items: T[] = [];
  for (const item of value) {
    const entry = read(item);
    if (entry === null) return null;
    items.push(entry);
  }
  return items;
}

function readBadge(value: unknown): MusicAccountBadge | null {
  if (!isRecord(value) || !isLabel(value.label)) return null;
  if (value.kind === 'image' && isHttpsUrl(value.src))
    return { kind: 'image', src: value.src, label: value.label };
  if (
    value.kind === 'glyph' &&
    isHttpsUrl(value.font) &&
    typeof value.glyph === 'string' &&
    [...value.glyph].length === 1
  )
    return { kind: 'glyph', font: value.font, glyph: value.glyph, label: value.label };
  return null;
}

function readNullableBadge(value: unknown): MusicAccountBadge | null | undefined {
  return value === null ? null : (readBadge(value) ?? undefined);
}

function readText(value: unknown): MusicAccountText | null {
  return isRecord(value) && isLabel(value.text) && typeof value.accent === 'boolean'
    ? { text: value.text, accent: value.accent }
    : null;
}

function readStat(value: unknown): MusicAccountStat | null {
  return isRecord(value) && isLabel(value.label) && isLabel(value.value)
    ? { label: value.label, value: value.value }
    : null;
}

function readLevel(value: unknown): MusicAccountLevel | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const badge = readNullableBadge(value.badge);
  const progress = value.progress;
  const readProgress =
    progress === null
      ? null
      : isRecord(progress) &&
          isLabel(progress.from) &&
          isLabel(progress.to) &&
          isRatio(progress.ratio)
        ? { from: progress.from, to: progress.to, ratio: progress.ratio }
        : undefined;
  if (
    badge === undefined ||
    readProgress === undefined ||
    !nullableLabel(value.title) ||
    !nullableLabel(value.detail) ||
    !nullableLabel(value.note)
  )
    return undefined;
  return {
    badge,
    title: value.title,
    detail: value.detail,
    progress: readProgress,
    note: value.note,
  };
}

function readProgress(value: unknown): MusicAccountProgress | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'streak') {
    const nodes = readList(value.nodes, (node) =>
      isRecord(node) && isLabel(node.label) && nullableLabel(node.tag)
        ? { label: node.label, tag: node.tag }
        : null,
    );
    if (
      !nodes ||
      typeof value.reached !== 'number' ||
      !Number.isSafeInteger(value.reached) ||
      value.reached < 0 ||
      value.reached > nodes.length ||
      !isRatio(value.fill)
    )
      return null;
    return { kind: 'streak', nodes, reached: value.reached, fill: value.fill };
  }
  if (value.kind === 'days') {
    const days = readList(value.days, (day) =>
      isRecord(day) &&
      isLabel(day.label) &&
      typeof day.done === 'boolean' &&
      typeof day.today === 'boolean'
        ? { label: day.label, done: day.done, today: day.today }
        : null,
    );
    return days ? { kind: 'days', days } : null;
  }
  if (
    value.kind === 'reward' &&
    isLabel(value.value) &&
    typeof value.done === 'boolean' &&
    isLabel(value.caption) &&
    isBrandColor(value.color)
  )
    return {
      kind: 'reward',
      value: value.value,
      done: value.done,
      caption: value.caption,
      color: value.color,
    };
  return null;
}

function readTask(value: unknown): MusicAccountTask | null {
  if (!isRecord(value) || !isLabel(value.id) || !isLabel(value.title)) return null;
  const detail = readList(value.detail, readText);
  const progress = readProgress(value.progress);
  const given = value.action;
  const action =
    given === null
      ? null
      : isRecord(given) &&
          isLabel(given.label) &&
          isLabel(given.doneLabel) &&
          typeof given.done === 'boolean'
        ? { label: given.label, doneLabel: given.doneLabel, done: given.done }
        : undefined;
  if (!detail || !progress || action === undefined) return null;
  return { id: value.id, title: value.title, detail, progress, action };
}

function readRow(value: unknown): MusicAccountRow | null {
  if (!isRecord(value) || !isLabel(value.label)) return null;
  const badge = readNullableBadge(value.badge);
  if (
    badge === undefined ||
    !nullableLabel(value.detail) ||
    !nullableLabel(value.value) ||
    typeof value.copy !== 'boolean'
  )
    return null;
  return { label: value.label, detail: value.detail, value: value.value, badge, copy: value.copy };
}

function readBackground(value: unknown): MusicAccountProfile['background'] | undefined {
  if (value === null) return null;
  return isRecord(value) &&
    isHttpsUrl(value.src) &&
    (value.layout === 'hero' || value.layout === 'banner')
    ? { src: value.src, layout: value.layout }
    : undefined;
}

/** 读 `/music/account` 与 `/music/check-in` 的答复；形状不对时答 null */
export function readMusicAccountProfile(value: unknown): MusicAccountProfile | null {
  if (!isRecord(value)) return null;
  const badges = readList(value.badges, readBadge);
  const background = readBackground(value.background);
  const stats = readList(value.stats, readStat, MUSIC_ACCOUNT_STATS);
  const tags = readList(value.tags, readText);
  const level = readLevel(value.level);
  const tasks = readList(value.tasks, readTask);
  const rows = readList(value.rows, readRow);
  if (
    !(value.avatar === null || isHttpsUrl(value.avatar)) ||
    !nullableLabel(value.nickname) ||
    !nullableLabel(value.meta) ||
    !nullableLabel(value.tasksTitle) ||
    !badges ||
    background === undefined ||
    !stats ||
    !tags ||
    level === undefined ||
    !tasks ||
    !rows
  )
    return null;
  return {
    avatar: value.avatar,
    nickname: value.nickname,
    badges,
    meta: value.meta,
    background,
    stats,
    tags,
    level,
    tasksTitle: value.tasksTitle,
    tasks,
    rows,
  };
}
