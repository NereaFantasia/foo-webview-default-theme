import { releaseFile, type ReleaseFile } from './contract.ts';

/**
 * 更新日志里自由排版的正文。发版时由 Markdown 解析成下列版块，界面用主题自己的组件显示。
 * 读取时不认识的版块显示它带的 `text`，没有 `text` 时显示里面的内容：以后新增版块，旧版主题仍能显示文字
 */

export const CHANGELOG_IMAGE_LIMIT = 4 * 1024 * 1024;
/** 嵌套层数上限，超出的内容不读 */
const MAX_DEPTH = 12;
const MARKS = ['strong', 'em', 'del', 'code'] as const;
const ALIGNS = ['left', 'center', 'right'] as const;
const THEME_TARGET = /^theme:[a-zA-Z]+(?:\/[a-zA-Z]+)?(?:#[a-zA-Z.]+)?$/;

export type LogMark = (typeof MARKS)[number];
export type LogAlign = (typeof ALIGNS)[number] | null;
/** `to` 是 https 地址，或 `theme:` 开头的主题内目标 */
export type LogInline =
  | string
  | { readonly br: true }
  | { readonly to: string; readonly children: readonly LogInline[] }
  | { readonly mark: LogMark; readonly children: readonly LogInline[] };

export interface LogPicture extends ReleaseFile {
  readonly width: number;
  readonly height: number;
}
export interface LogImage {
  readonly alt: string;
  readonly light: LogPicture;
  /** 深色模式用的图；没有时两种模式共用 `light` */
  readonly dark?: LogPicture;
}
export interface LogButton {
  readonly label: string;
  readonly to: string;
  readonly primary: boolean;
}
export interface LogCard {
  readonly title: string;
  readonly icon?: string;
  readonly image?: LogImage;
  readonly children: readonly LogBlock[];
}
export type LogBlock =
  | { readonly type: 'heading'; readonly level: 2 | 3; readonly children: readonly LogInline[] }
  | { readonly type: 'paragraph'; readonly children: readonly LogInline[] }
  | {
      readonly type: 'list';
      /** 有序列表的起始序号；无序列表是 null */
      readonly start: number | null;
      readonly items: readonly (readonly LogBlock[])[];
    }
  | { readonly type: 'quote'; readonly children: readonly LogBlock[] }
  | { readonly type: 'code'; readonly text: string }
  | {
      readonly type: 'table';
      readonly align: readonly LogAlign[];
      /** 第一行是表头 */
      readonly rows: readonly (readonly (readonly LogInline[])[])[];
    }
  | { readonly type: 'divider' }
  | { readonly type: 'image'; readonly image: LogImage }
  | {
      readonly type: 'note';
      readonly tone: 'info' | 'warning';
      readonly children: readonly LogBlock[];
    }
  | {
      readonly type: 'split';
      readonly image: LogImage;
      readonly side: 'left' | 'right';
      readonly children: readonly LogBlock[];
    }
  | { readonly type: 'cards'; readonly cards: readonly LogCard[] }
  | {
      readonly type: 'details';
      readonly title: string;
      readonly open: boolean;
      readonly children: readonly LogBlock[];
    }
  | { readonly type: 'actions'; readonly buttons: readonly LogButton[] };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 正文里的链接与按钮只能指向 https 网页，或主题里的页面与设置 */
export function isLogTarget(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.startsWith('theme:')) return THEME_TARGET.test(value);
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function inlines(value: unknown, depth = 0): LogInline[] {
  if (!Array.isArray(value) || depth > MAX_DEPTH) return [];
  return value.flatMap((node: unknown): LogInline[] => {
    if (typeof node === 'string') return node ? [node] : [];
    if (!record(node)) return [];
    if (node.br === true) return [{ br: true }];
    const children = inlines(node.children, depth + 1);
    if (children.length === 0) return typeof node.text === 'string' ? [node.text] : [];
    if (isLogTarget(node.to)) return [{ to: node.to, children }];
    const mark = MARKS.find((known) => known === node.mark);
    return mark ? [{ mark, children }] : children;
  });
}

function picture(value: unknown): LogPicture | null {
  const file = releaseFile(value, CHANGELOG_IMAGE_LIMIT);
  if (!file || !record(value)) return null;
  const { width, height } = value;
  const side = (size: unknown): size is number =>
    typeof size === 'number' && Number.isInteger(size) && size > 0;
  return side(width) && side(height) ? { ...file, width, height } : null;
}

export function readLogImage(value: unknown): LogImage | null {
  if (!record(value)) return null;
  const light = picture(value.light);
  const dark = picture(value.dark);
  if (!light) return null;
  return { alt: typeof value.alt === 'string' ? value.alt : '', light, ...(dark ? { dark } : {}) };
}

function card(value: unknown, depth: number): LogCard[] {
  if (!record(value) || typeof value.title !== 'string') return [];
  const image = readLogImage(value.image);
  return [
    {
      title: value.title,
      ...(typeof value.icon === 'string' ? { icon: value.icon } : {}),
      ...(image ? { image } : {}),
      children: readLogBlocks(value.children, depth),
    },
  ];
}

function button(value: unknown): LogButton[] {
  if (!record(value) || typeof value.label !== 'string' || !isLogTarget(value.to)) return [];
  return [{ label: value.label, to: value.to, primary: value.primary === true }];
}

function block(value: unknown, depth: number): LogBlock[] {
  if (!record(value)) return [];
  const each = (list: unknown): unknown[] => (Array.isArray(list) ? list : []);
  const blocks = () => readLogBlocks(value.children, depth + 1);
  switch (value.type) {
    case 'heading':
      return [
        { type: 'heading', level: value.level === 3 ? 3 : 2, children: inlines(value.children) },
      ];
    case 'paragraph':
      return [{ type: 'paragraph', children: inlines(value.children) }];
    case 'list':
      return [
        {
          type: 'list',
          start: Number.isInteger(value.start) ? Number(value.start) : null,
          items: each(value.items).map((item) => readLogBlocks(item, depth + 1)),
        },
      ];
    case 'quote':
      return [{ type: 'quote', children: blocks() }];
    case 'code':
      return typeof value.text === 'string' ? [{ type: 'code', text: value.text }] : [];
    case 'table':
      return [
        {
          type: 'table',
          align: each(value.align).map((side) => ALIGNS.find((known) => known === side) ?? null),
          rows: each(value.rows).map((row) => each(row).map((cell) => inlines(cell))),
        },
      ];
    case 'divider':
      return [{ type: 'divider' }];
    case 'image': {
      const image = readLogImage(value.image);
      return image ? [{ type: 'image', image }] : [];
    }
    case 'note':
      return [
        { type: 'note', tone: value.tone === 'warning' ? 'warning' : 'info', children: blocks() },
      ];
    case 'split': {
      const image = readLogImage(value.image);
      const children = blocks();
      const side = value.side === 'left' ? 'left' : 'right';
      return image ? [{ type: 'split', image, side, children }] : children;
    }
    case 'cards':
      return [{ type: 'cards', cards: each(value.cards).flatMap((item) => card(item, depth + 1)) }];
    case 'details': {
      const children = blocks();
      if (typeof value.title !== 'string') return children;
      return [{ type: 'details', title: value.title, open: value.open === true, children }];
    }
    case 'actions':
      return [{ type: 'actions', buttons: each(value.buttons).flatMap(button) }];
    default:
      return typeof value.text === 'string'
        ? [{ type: 'paragraph', children: [value.text] }]
        : blocks();
  }
}

export function readLogBlocks(value: unknown, depth = 0): LogBlock[] {
  if (!Array.isArray(value) || depth > MAX_DEPTH) return [];
  return value.flatMap((item: unknown) => block(item, depth));
}

/** 版块里面的各个版块，不含更深的层 */
function childBlocks(item: LogBlock): readonly LogBlock[] {
  switch (item.type) {
    case 'list':
      return item.items.flat();
    case 'cards':
      return item.cards.flatMap(({ children }) => children);
    case 'quote':
    case 'note':
    case 'split':
    case 'details':
      return item.children;
    case 'heading':
    case 'paragraph':
    case 'code':
    case 'table':
    case 'divider':
    case 'image':
    case 'actions':
      return [];
  }
}

function imagesIn(blocks: readonly LogBlock[]): LogImage[] {
  return blocks.flatMap((item): LogImage[] => {
    const inside = imagesIn(childBlocks(item));
    if (item.type === 'image' || item.type === 'split') return [item.image, ...inside];
    if (item.type === 'cards')
      return [...item.cards.flatMap(({ image }) => image ?? []), ...inside];
    return inside;
  });
}

/** 正文与封面图用到的图片文件，每个地址一份 */
export function logPictures(cover: LogImage | null, blocks: readonly LogBlock[]): LogPicture[] {
  const files = [...(cover ? [cover] : []), ...imagesIn(blocks)].flatMap(({ light, dark }) =>
    dark ? [light, dark] : [light],
  );
  return [...new Map(files.map((file) => [file.url, file])).values()];
}

function targetsOf(inline: LogInline): string[] {
  if (typeof inline === 'string' || 'br' in inline) return [];
  return [...('to' in inline ? [inline.to] : []), ...inline.children.flatMap(targetsOf)];
}

/** 正文里全部链接与按钮的目标 */
export function logTargets(blocks: readonly LogBlock[]): string[] {
  return blocks.flatMap((item): string[] => {
    if (item.type === 'heading' || item.type === 'paragraph')
      return item.children.flatMap(targetsOf);
    if (item.type === 'table') return item.rows.flat(2).flatMap(targetsOf);
    if (item.type === 'actions') return item.buttons.map(({ to }) => to);
    return logTargets(childBlocks(item));
  });
}
