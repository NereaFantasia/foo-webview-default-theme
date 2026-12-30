import type {
  BlockContent,
  DefinitionContent,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
} from 'mdast';
import type { ContainerDirective, LeafDirective } from 'mdast-util-directive';
import { directiveFromMarkdown } from 'mdast-util-directive';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm';
import { toMarkdown } from 'mdast-util-to-markdown';
import { directive } from 'micromark-extension-directive';
import { gfm } from 'micromark-extension-gfm';
import type { ChangelogIcon } from './changelog.ts';
import {
  isLogTarget,
  type LogBlock,
  type LogButton,
  type LogCard,
  type LogImage,
  type LogInline,
  type LogPicture,
} from './changelogBlocks.ts';

/**
 * 把更新日志里自由排版的一段 Markdown 解析成版块。只在发版与测试时运行，不进主题的安装包。
 * 支持 GFM 的标题、列表、表格、引用、代码、图片与链接，另有下列版块，嵌套时外层多写一个冒号：
 *
 *   ::cover[图片说明]{src=图.webp dark=深色图.webp}   页首大图，每页一张
 *   ::image[图片说明]{src=图.webp dark=深色图.webp}   深浅两张图；只有一张时用普通的图片写法
 *   ::button[文字]{to="theme:settings/appearance" primary}   相邻的按钮排成一行
 *   :::note 或 :::warning                             提示条
 *   :::split{side=left}                               图文并排，第一项是图片，side 是图片所在的一侧
 *   :::details[标题]{open}                            可折叠的一组
 *   ::::cards 里面放 :::card[标题]{icon=player}       卡片组，卡片开头可以放一张图片
 *
 * 链接与按钮指向 https 网页，或 `theme:` 开头的主题内目标，写法见 `app/changelogLinks.ts` 的 `readThemeLink`
 */

type Node = RootContent | PhrasingContent;
type Directive = ContainerDirective | LeafDirective;

export type ReadPicture = (path: string) => LogPicture;
export interface BodyOptions {
  /** 正文第一行在源文件里的行号 */
  readonly first: number;
  readonly icons: readonly ChangelogIcon[];
  readonly picture: ReadPicture;
  readonly fail: (at: number, message: string) => never;
}
export interface LogBody {
  readonly cover: LogImage | null;
  readonly blocks: LogBlock[];
  /** 发行页用的普通 Markdown：版块改写成标题、引用与列表，主题内的链接只留文字 */
  readonly plain: string;
}

export const WIDE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;

/** 折行接回一行：接缝两边都是中文字符或全角标点时直接相连，否则隔一个空格。一边为空时只看另一边 */
export function joinLines(head: string, tail: string): string {
  const last = Array.from(head).at(-1);
  const first = Array.from(tail).at(0);
  const tight = [last, first].every((side) => side === undefined || WIDE.test(side));
  return tight ? head + tail : `${head} ${tail}`;
}

function parse(source: string): Root {
  return fromMarkdown(source, {
    // 行内的 `:名称` 不作指令，否则「foobar2000:设置」一类文字会被吃掉
    extensions: [gfm(), { flow: directive().flow ?? {} }],
    mdastExtensions: [gfmFromMarkdown(), directiveFromMarkdown()],
  });
}

export function parseLogBody(source: string, options: BodyOptions): LogBody {
  const { first, icons, picture } = options;
  let cover: LogImage | null = null;

  function stop(node: Node, message: string): never {
    return options.fail(first + (node.position?.start.line ?? 1) - 1, message);
  }

  function target(node: Node, to: string): string {
    if (!isLogTarget(to)) stop(node, `链接 ${to} 要以 https:// 或 theme: 开头`);
    return to;
  }

  function file(node: Node, path: string): LogPicture {
    try {
      return picture(path);
    } catch (error) {
      return stop(node, error instanceof Error ? error.message : String(error));
    }
  }

  function inline(node: PhrasingContent): LogInline[] {
    switch (node.type) {
      case 'text':
        return [node.value.split(/\s*\n\s*/).reduce(joinLines)];
      case 'break':
        return [{ br: true }];
      case 'inlineCode':
        return [{ mark: 'code', children: [node.value] }];
      case 'strong':
        return [{ mark: 'strong', children: inlines(node.children) }];
      case 'emphasis':
        return [{ mark: 'em', children: inlines(node.children) }];
      case 'delete':
        return [{ mark: 'del', children: inlines(node.children) }];
      case 'link':
        return [{ to: target(node, node.url), children: inlines(node.children) }];
      case 'image':
        return stop(node, '图片要单独成段');
      case 'html':
        return stop(node, '不支持 HTML');
      case 'textDirective':
      case 'linkReference':
      case 'imageReference':
      case 'footnoteReference':
        return stop(node, `不支持的写法 ${node.type}`);
    }
  }
  const inlines = (nodes: readonly PhrasingContent[]) => nodes.flatMap(inline);
  const plainText = (nodes: readonly PhrasingContent[]): string =>
    nodes.map((node) => ('value' in node ? node.value : plainText(childrenOf(node)))).join('');

  /** 单独成段的图片 */
  function soleImage(node: Node | undefined): LogImage | null {
    if (node?.type === 'leafDirective' && node.name === 'image') return picturePair(node);
    if (node?.type !== 'paragraph' || node.children.length !== 1) return null;
    const [only] = node.children;
    return only?.type === 'image' ? { alt: only.alt ?? '', light: file(node, only.url) } : null;
  }

  function attributes(node: Directive, allowed: readonly string[]): Record<string, string> {
    const given = node.attributes ?? {};
    for (const name of Object.keys(given))
      if (!allowed.includes(name))
        stop(
          node,
          `${node.name} 不认识的属性 ${name}${allowed.length ? `，可用：${allowed.join('、')}` : ''}`,
        );
    return Object.fromEntries(Object.entries(given).map(([name, value]) => [name, value ?? '']));
  }

  function picturePair(node: LeafDirective): LogImage {
    const { src, dark } = attributes(node, ['src', 'dark']);
    if (!src) return stop(node, `${node.name} 缺少 src`);
    return {
      alt: plainText(node.children),
      light: file(node, src),
      ...(dark ? { dark: file(node, dark) } : {}),
    };
  }

  function button(node: LeafDirective): LogButton {
    const given = attributes(node, ['to', 'primary']);
    const label = plainText(node.children);
    if (!label) stop(node, '按钮缺少文字');
    if (!given.to) return stop(node, '按钮缺少 to');
    return { label, to: target(node, given.to), primary: given.primary !== undefined };
  }

  /** 方括号里的标题与其余内容 */
  function labeled(node: ContainerDirective): { title: string; content: RootContent[] } {
    const [head, ...rest] = node.children;
    if (head?.type === 'paragraph' && head.data?.directiveLabel)
      return { title: plainText(head.children), content: rest };
    return { title: '', content: node.children };
  }

  function card(node: RootContent): LogCard {
    if (node.type !== 'containerDirective' || node.name !== 'card')
      return stop(node, 'cards 里只能放 card');
    const { icon } = attributes(node, ['icon']);
    if (icon !== undefined && !(icons as readonly string[]).includes(icon))
      stop(node, `图标 ${icon} 不认识，可用：${icons.join('、')}`);
    const { title, content } = labeled(node);
    if (!title) stop(node, '卡片缺少标题');
    const image = soleImage(content[0]);
    return {
      title,
      ...(icon ? { icon } : {}),
      ...(image ? { image } : {}),
      children: blocks(image ? content.slice(1) : content),
    };
  }

  function container(node: ContainerDirective): LogBlock {
    const { title, content } = labeled(node);
    switch (node.name) {
      case 'note':
      case 'warning':
        attributes(node, []);
        return {
          type: 'note',
          tone: node.name === 'note' ? 'info' : 'warning',
          children: blocks(content),
        };
      case 'split': {
        const { side = 'right' } = attributes(node, ['side']);
        if (side !== 'left' && side !== 'right') return stop(node, 'side 只能是 left 或 right');
        const image = soleImage(content[0]);
        if (!image) return stop(node, 'split 的第一项要是图片');
        return { type: 'split', image, side, children: blocks(content.slice(1)) };
      }
      case 'details': {
        const { open } = attributes(node, ['open']);
        if (!title) stop(node, 'details 缺少标题');
        return { type: 'details', title, open: open !== undefined, children: blocks(content) };
      }
      case 'cards':
        attributes(node, []);
        return { type: 'cards', cards: content.map(card) };
      default:
        return stop(node, `不认识的版块 ${node.name}`);
    }
  }

  function one(node: RootContent): LogBlock | null {
    const image = soleImage(node);
    if (image) return { type: 'image', image };
    if (node.type === 'heading') {
      if (node.depth < 5) stop(node, '正文里的标题用五级与六级');
      return { type: 'heading', level: node.depth === 5 ? 2 : 3, children: inlines(node.children) };
    }
    if (node.type === 'paragraph') return { type: 'paragraph', children: inlines(node.children) };
    if (node.type === 'list')
      return {
        type: 'list',
        start: node.ordered ? (node.start ?? 1) : null,
        items: node.children.map((item) => blocks(item.children)),
      };
    if (node.type === 'blockquote') return { type: 'quote', children: blocks(node.children) };
    if (node.type === 'code') return { type: 'code', text: node.value };
    if (node.type === 'thematicBreak') return { type: 'divider' };
    if (node.type === 'table')
      return {
        type: 'table',
        align: (node.align ?? []).map((side) => side ?? null),
        rows: node.children.map((row) => row.children.map((cell) => inlines(cell.children))),
      };
    if (node.type === 'containerDirective') return container(node);
    if (node.type === 'leafDirective') {
      if (node.name === 'button') return { type: 'actions', buttons: [button(node)] };
      if (node.name !== 'cover') return stop(node, `不认识的版块 ${node.name}`);
      if (cover) stop(node, '每页只能有一张 cover');
      cover = picturePair(node);
      return null;
    }
    return stop(node, node.type === 'html' ? '不支持 HTML' : `不支持的写法 ${node.type}`);
  }

  function blocks(nodes: readonly RootContent[]): LogBlock[] {
    const made: LogBlock[] = [];
    for (const node of nodes) {
      const next = one(node);
      const last = made.at(-1);
      if (next?.type === 'actions' && last?.type === 'actions')
        made[made.length - 1] = { type: 'actions', buttons: [...last.buttons, ...next.buttons] };
      else if (next) made.push(next);
    }
    return made;
  }

  const root = parse(source);
  const made = blocks(root.children);
  return {
    cover,
    blocks: made,
    plain: toMarkdown(
      { type: 'root', children: plainNodes(root.children, picture) },
      { extensions: [gfmToMarkdown()], bullet: '-' },
    ).trim(),
  };
}

type Flow = BlockContent | DefinitionContent;

function childrenOf(node: PhrasingContent): readonly PhrasingContent[] {
  return 'children' in node ? node.children : [];
}

/** 发行页不认识的写法换成普通 Markdown。调用前已经解析过一遍，这里不再报错 */
function plainNodes(nodes: readonly RootContent[], picture: ReadPicture): Flow[] {
  const paragraph = (children: PhrasingContent[]): Paragraph => ({ type: 'paragraph', children });
  const phrases = (list: readonly PhrasingContent[]): PhrasingContent[] =>
    list.flatMap((node): PhrasingContent[] => {
      if (node.type === 'image') return [{ ...node, url: picture(node.url).url }];
      if (node.type === 'link' && node.url.startsWith('theme:')) return phrases(node.children);
      return 'children' in node
        ? [{ ...node, children: phrases(node.children) } as typeof node]
        : [node];
    });
  return nodes.flatMap((node): Flow[] => {
    if (node.type === 'heading')
      return [
        { type: 'heading', depth: node.depth === 5 ? 4 : 5, children: phrases(node.children) },
      ];
    if (node.type === 'paragraph') return [paragraph(phrases(node.children))];
    if (node.type === 'blockquote')
      return [{ ...node, children: plainNodes(node.children, picture) }];
    if (node.type === 'list') {
      const items = node.children.map((item) => ({
        ...item,
        children: plainNodes(item.children, picture),
      }));
      return [{ ...node, children: items }];
    }
    if (node.type === 'table') {
      const rows = node.children.map((row) => ({
        ...row,
        children: row.children.map((cell) => ({ ...cell, children: phrases(cell.children) })),
      }));
      return [{ ...node, children: rows }];
    }
    if (node.type === 'leafDirective') {
      const { src, to } = node.attributes ?? {};
      const alt = toMarkdown(paragraph(node.children)).trim();
      if (src) return [paragraph([{ type: 'image', url: picture(src).url, alt }])];
      return to?.startsWith('https:')
        ? [paragraph([{ type: 'link', url: to, children: [...node.children] as never }])]
        : [];
    }
    if (node.type === 'containerDirective') {
      const [head, ...rest] = node.children;
      const label = head?.type === 'paragraph' && head.data?.directiveLabel ? head : null;
      const content = plainNodes(label ? rest : node.children, picture);
      if (node.name === 'note' || node.name === 'warning')
        return [{ type: 'blockquote', children: content }];
      if (!label) return content;
      const depth = node.name === 'card' ? 5 : 4;
      return [{ type: 'heading', depth, children: label.children }, ...content];
    }
    return node.type === 'code' || node.type === 'thematicBreak' ? [node] : [];
  });
}
