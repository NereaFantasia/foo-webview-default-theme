import {
  CHANGELOG_FORMAT,
  CHANGELOG_ICONS,
  CHANGELOG_LIMITS,
  canonicalLanguage,
  codePoints,
  isCalendarDate,
  readChangelog,
  type ChangelogEntry,
  type ChangelogIcon,
  type ChangelogItem,
  type ChangelogNotes,
} from './changelog.ts';
import { logPictures, type LogBlock, type LogInline } from './changelogBlocks.ts';
import {
  WIDE,
  joinLines,
  parseLogBody,
  type LogBody,
  type ReadPicture,
} from './changelogMarkdown.ts';
import { CHANGELOG_LIMIT, compareVersions, isStableVersion } from './contract.ts';

/**
 * 更新日志的源文件，即仓库根的 CHANGELOG.md，写法如下：
 *
 *   ## 0.6.0 - 2027-01-10         版本与日期，日期可省；版本从高到低排
 *   ### zh-CN                     语言，写成规范的大小写
 *   #### 页标题
 *   一段摘要，可以折成几行
 *   其余自由排版                   支持的写法见 `changelogMarkdown.ts` 开头的说明
 *
 * 主题 0.5.1 及更早的版本不认识自由排版，看到的是由它生成的纯文字版：图文并排与卡片算作亮点，列表算作修复。
 * 内容简单时可以改用固定写法，各版主题都能完整显示：
 *
 *   - [update] **亮点标题** 说明   续行缩进两格以上
 *   ##### 修复                    标题文字随语言自定
 *   - 一条修复
 *
 * 第一个版本标题之前是给人看的导语，不解析。这里比读日志的一侧严格：那边遇到写错的条目丢掉了事，
 * 这里遇到就报错停下，并指出是第几行。
 */

/** 一个版本的图片总大小上限，两种语言共用的图片只算一次 */
const PICTURES_LIMIT = 8 * 1024 * 1024;

export interface SourceEntry extends ChangelogEntry {
  /** 每种语言自由排版的正文写成普通 Markdown，只用来拼发行页正文。 */
  readonly plain: Readonly<Record<string, string>>;
}

interface DraftLine {
  readonly at: number;
  text: string;
}
interface DraftItem extends DraftLine {
  readonly icon: ChangelogIcon;
  readonly title: string;
}
interface DraftPage {
  readonly at: number;
  readonly language: string;
  readonly lines: DraftLine[];
  title: string | null;
  summary: string | null;
  /** 摘要后面空过一行或已经出现亮点，再来一段就是第二段。 */
  summaryClosed: boolean;
  readonly items: DraftItem[];
  readonly fixes: DraftLine[];
  fixesTitle: string | null;
  /** 缩进的续行接到哪里；空行之后不再接。 */
  open: 'summary' | 'item' | 'fix' | null;
}
interface DraftEntry {
  readonly at: number;
  readonly version: string;
  readonly date: string | null;
  readonly pages: DraftPage[];
}

const HEADING = /^(#{1,6})(?: +(.*))?$/;
const VERSION_HEADING = /^(\S+)(?: - (\S+))?$/;
const ITEM = /^- \[([^\]]*)\] \*\*(.+?)\*\*(?: +(.*))?$/;
const CONTINUATION = /^ {2,}(\S.*)$/;
const OTHER_LIST = /^\s*(?:[*+]|\d+[.)])\s/;
/** 不可能是摘要的行：标题、列表、引用、表格、代码、图片与版块 */
const BLOCK_START = /^(?:[-*+]|\d+[.)]|>|\||:{2,}|`{3}|#{1,6}|!\[)/;
const HIGHLIGHT_START = /^- \[[^\]]*\](?!\()/;
const MARKUP = /\*\*|`|\]\(/;

function fail(at: number, message: string): never {
  throw new Error(`CHANGELOG.md 第 ${at} 行：${message}`);
}

function limit(at: number, label: string, value: string, max: number): string {
  if (codePoints(value) > max) fail(at, `${label}超过 ${max} 个字符`);
  return value;
}

function isIcon(value: string): value is ChangelogIcon {
  return (CHANGELOG_ICONS as readonly string[]).includes(value);
}

function startEntry(at: number, heading: string, before: readonly SourceEntry[]): DraftEntry {
  const match = VERSION_HEADING.exec(heading);
  const version = match?.[1] ?? '';
  const date = match?.[2] ?? null;
  if (!isStableVersion(version))
    fail(at, '二级标题要写成「版本」或「版本 - YYYY-MM-DD」，版本是稳定版号');
  if (date !== null && !isCalendarDate(date)) fail(at, `日期 ${date} 不存在，要写成 YYYY-MM-DD`);
  if (before.some((entry) => entry.version === version)) fail(at, `版本 ${version} 写了两次`);
  const previous = before.at(-1);
  if (previous && (compareVersions(previous.version, version) ?? 0) <= 0)
    fail(at, `版本要从高到低排，${version} 不应排在 ${previous.version} 后面`);
  if (before.length >= CHANGELOG_LIMITS.entries)
    fail(at, `版本超过 ${CHANGELOG_LIMITS.entries} 个`);
  return { at, version, date, pages: [] };
}

function startPage(at: number, language: string, entry: DraftEntry): DraftPage {
  const canonical = canonicalLanguage(language);
  if (canonical === null) fail(at, `语言标签 ${language} 写错了，要写成 zh-CN、en 这样的标签`);
  if (canonical !== language) fail(at, `语言标签要写成规范形式 ${canonical}`);
  if (entry.pages.some((page) => page.language === language)) fail(at, `语言 ${language} 写了两次`);
  if (entry.pages.length >= CHANGELOG_LIMITS.languages)
    fail(at, `语言超过 ${CHANGELOG_LIMITS.languages} 种`);
  return {
    at,
    language,
    lines: [],
    title: null,
    summary: null,
    summaryClosed: false,
    items: [],
    fixes: [],
    fixesTitle: null,
    open: null,
  };
}

function pageHeading(at: number, level: number, heading: string, page: DraftPage): void {
  if (level === 4) {
    if (page.title !== null) fail(at, '每页只能有一个四级页标题');
    if (!heading) fail(at, '页标题是空的');
    page.title = limit(at, '页标题', heading, CHANGELOG_LIMITS.title);
    return;
  }
  if (level === 5) {
    if (page.title === null) fail(at, '修复小节要写在页标题后面');
    if (page.fixesTitle !== null) fail(at, '每页只能有一个修复小节');
    if (!heading) fail(at, '修复小节的标题是空的');
    page.fixesTitle = heading;
    page.summaryClosed = true;
    page.open = null;
    return;
  }
  fail(at, `认不出的 ${level} 级标题，版本里只用二到五级`);
}

function pageLine(at: number, line: string, page: DraftPage): void {
  if (page.title === null) fail(at, '语言标题下第一项要是四级页标题');
  const continued = CONTINUATION.exec(line);
  if (continued) {
    const rest = continued[1] ?? '';
    const last =
      page.open === 'item'
        ? page.items.at(-1)
        : page.open === 'fix'
          ? page.fixes.at(-1)
          : undefined;
    if (!last) fail(at, '缩进的续行要紧跟在亮点或修复后面');
    last.text = last.text ? joinLines(last.text, rest) : rest;
    return;
  }
  if (OTHER_LIST.test(line)) fail(at, '列表只用 - 开头');
  if (line === '-' || line.startsWith('- ')) {
    page.summaryClosed = true;
    if (page.fixesTitle === null) {
      const item = ITEM.exec(line);
      if (!item) fail(at, '亮点要写成 - [图标] **标题** 说明');
      const icon = item[1] ?? '';
      if (!isIcon(icon)) fail(at, `图标 ${icon} 不认识，可用：${CHANGELOG_ICONS.join('、')}`);
      if (page.items.length >= CHANGELOG_LIMITS.items)
        fail(at, `亮点超过 ${CHANGELOG_LIMITS.items} 条`);
      const title = limit(at, '亮点标题', (item[2] ?? '').trim(), CHANGELOG_LIMITS.title);
      page.items.push({ at, icon, title, text: (item[3] ?? '').trim() });
      page.open = 'item';
    } else {
      const text = line.slice(1).trim();
      if (!text) fail(at, '修复是空的');
      if (page.fixes.length >= CHANGELOG_LIMITS.fixes)
        fail(at, `修复超过 ${CHANGELOG_LIMITS.fixes} 条`);
      page.fixes.push({ at, text });
      page.open = 'fix';
    }
    return;
  }
  if (page.summaryClosed) fail(at, '摘要只能有一段，并且写在亮点之前');
  const text = line.trim();
  page.summary = page.summary === null ? text : joinLines(page.summary, text);
  page.open = 'summary';
}

/** 只有固定写法的亮点与修复。没有亮点、修复里又用了 Markdown 标记的，按自由排版读 */
function isListOnly(lines: readonly DraftLine[]): boolean {
  const written = lines.map(({ text }) => text).filter(Boolean);
  const fixes = written.findIndex((text) => text.startsWith('##### '));
  const listed = written.every((text, index) => {
    if (index === fixes || CONTINUATION.test(text)) return true;
    return fixes >= 0 && index > fixes ? /^-(?: |$)/.test(text) : HIGHLIGHT_START.test(text);
  });
  return (
    listed && (HIGHLIGHT_START.test(written[0] ?? '') || !written.some((text) => MARKUP.test(text)))
  );
}

/** 自由排版的正文从第几行开始；没有时答总行数 */
function bodyStart(lines: readonly DraftLine[]): number {
  const title = lines.findIndex(({ text }) => text.startsWith('#### '));
  if (title < 0) return lines.length;
  let at = title + 1;
  while (at < lines.length && !lines[at]?.text) at += 1;
  while (at < lines.length && lines[at]?.text && !BLOCK_START.test(lines[at]?.text ?? '')) at += 1;
  return isListOnly(lines.slice(at)) ? lines.length : at;
}

function feed(page: DraftPage, lines: readonly DraftLine[]): void {
  for (const { at, text } of lines) {
    const heading = HEADING.exec(text);
    if (heading) pageHeading(at, heading[1]?.length ?? 0, (heading[2] ?? '').trim(), page);
    else if (text) pageLine(at, text, page);
    else {
      if (page.open === 'summary') page.summaryClosed = true;
      page.open = null;
    }
  }
}

const inlineText = (nodes: readonly LogInline[]): string =>
  nodes
    .map((node) =>
      typeof node === 'string' ? node : 'br' in node ? ' ' : inlineText(node.children),
    )
    .join('');

/** 段落与列表的文字，标题、图片与按钮不算；列表各项用分号隔开 */
function blockText(blocks: readonly LogBlock[]): string {
  return blocks
    .map((block): string => {
      if (block.type === 'paragraph') return inlineText(block.children);
      if (block.type === 'list') {
        const items = block.items.map(blockText);
        return items.join(WIDE.test(items.join('')) ? '；' : '; ');
      }
      if (block.type === 'quote' || block.type === 'note') return blockText(block.children);
      if (block.type === 'split' || block.type === 'details') return blockText(block.children);
      return '';
    })
    .filter(Boolean)
    .reduce(joinLines, '');
}

const cut = (value: string, max: number) => Array.from(value.trim()).slice(0, max).join('').trim();

/** 自由排版的正文写成旧版主题认识的亮点与修复，超出条数的亮点并入修复 */
function plainNotes(blocks: readonly LogBlock[]): Pick<ChangelogNotes, 'items' | 'fixes'> {
  const items: ChangelogItem[] = [];
  const fixes: string[] = [];
  const add = (title: string, content: readonly LogBlock[], icon?: string) => {
    if (title.trim())
      items.push({
        icon: CHANGELOG_ICONS.find((known) => known === icon) ?? 'sparkle',
        title: cut(title, CHANGELOG_LIMITS.title),
        text: cut(blockText(content), CHANGELOG_LIMITS.text),
      });
  };
  const visit = (list: readonly LogBlock[]) => {
    for (const block of list) {
      if (block.type === 'split') {
        const heading = block.children.find((child) => child.type === 'heading');
        add(heading ? inlineText(heading.children) : block.image.alt, block.children);
      } else if (block.type === 'cards')
        for (const { title, icon, children } of block.cards) add(title, children, icon);
      else if (block.type === 'list')
        fixes.push(...block.items.map((item) => cut(blockText(item), CHANGELOG_LIMITS.text)));
      else if (block.type === 'details') visit(block.children);
    }
  };
  visit(blocks);
  const extra = items
    .slice(CHANGELOG_LIMITS.items)
    .map(({ title, text }) => cut(text ? `${title} ${text}` : title, CHANGELOG_LIMITS.text));
  return {
    items: items.slice(0, CHANGELOG_LIMITS.items),
    fixes: [...extra, ...fixes].filter(Boolean).slice(0, CHANGELOG_LIMITS.fixes),
  };
}

function finishPage(
  page: DraftPage,
  picture: ReadPicture,
): { notes: ChangelogNotes; body: LogBody | null } {
  const start = bodyStart(page.lines);
  feed(page, page.lines.slice(0, start));
  const { title, fixesTitle } = page;
  if (title === null) fail(page.at, '这一页缺四级页标题');
  if (fixesTitle !== null && page.fixes.length === 0) fail(page.at, '修复小节下面没有条目');
  const summary = limit(page.at, '摘要', page.summary ?? '', CHANGELOG_LIMITS.summary);
  const items: ChangelogItem[] = page.items.map((item) => ({
    icon: item.icon,
    title: item.title,
    text: limit(item.at, '亮点说明', item.text, CHANGELOG_LIMITS.text),
  }));
  const fixes = page.fixes.map((fix) => limit(fix.at, '修复', fix.text, CHANGELOG_LIMITS.text));
  for (const { at, text } of [...page.items, ...page.fixes])
    if (/\*\*|\]\(/.test(text)) fail(at, '固定写法的亮点与修复是纯文本，加粗与链接要改用自由排版');
  const rest = page.lines.slice(start);
  const first = rest[0]?.at;
  if (first !== undefined && !summary) fail(first, '正文前面要先写一段摘要');
  const body =
    first === undefined
      ? null
      : parseLogBody(rest.map(({ text }) => text).join('\n'), {
          first,
          icons: CHANGELOG_ICONS,
          picture,
          fail,
        });
  if (!summary && items.length === 0 && fixes.length === 0)
    fail(page.at, '这一页只有标题：摘要、亮点、修复至少写一项');
  return {
    notes: {
      title,
      summary,
      ...(body ? plainNotes(body.blocks) : { items, fixes }),
      ...(fixesTitle === null ? {} : { fixesTitle }),
      ...(body?.cover ? { cover: body.cover } : {}),
      ...(body?.blocks.length ? { body: body.blocks } : {}),
    },
    body,
  };
}

/** 各个版本用到的图片，每个地址一份 */
export function changelogPictures(entries: readonly ChangelogEntry[]) {
  const pictures = entries
    .flatMap(({ notes }) => Object.values(notes))
    .flatMap(({ cover, body }) => logPictures(cover ?? null, body ?? []));
  return [...new Map(pictures.map((picture) => [picture.url, picture])).values()];
}

function finishEntry(entry: DraftEntry, picture: ReadPicture): SourceEntry {
  if (entry.pages.length === 0) fail(entry.at, '这个版本一种语言都没写');
  const notes: Record<string, ChangelogNotes> = {};
  const plain: Record<string, string> = {};
  for (const page of entry.pages) {
    const done = finishPage(page, picture);
    notes[page.language] = done.notes;
    if (done.body) plain[page.language] = done.body.plain;
  }
  const made = { version: entry.version, date: entry.date, notes, plain };
  const size = changelogPictures([made]).reduce((sum, file) => sum + file.size, 0);
  if (size > PICTURES_LIMIT)
    fail(
      entry.at,
      `图片一共 ${(size / 1024 ** 2).toFixed(1)} MB，超过 ${PICTURES_LIMIT / 1024 ** 2} MB`,
    );
  return made;
}

/**
 * 按版本从高到低交回全部条目；任何一处写得不合要求都抛错，消息里带行号。
 * `picture` 按正文里写的路径读出图片的地址、尺寸与哈希
 */
export function parseChangelogSource(
  source: string,
  picture: ReadPicture = (path) => {
    throw new Error(`没有读取图片的方法，用不了 ${path}`);
  },
): SourceEntry[] {
  const entries: SourceEntry[] = [];
  let entry: DraftEntry | null = null;
  let page: DraftPage | null = null;
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const at = index + 1;
    const line = raw.trimEnd();
    const heading = HEADING.exec(line);
    const level = heading?.[1]?.length ?? 0;
    const title = (heading?.[2] ?? '').trim();
    if (level === 2) {
      if (entry) entries.push(finishEntry(entry, picture));
      entry = startEntry(at, title, entries);
      page = null;
    } else if (!entry) {
      // 导语
    } else if (level === 3) {
      page = startPage(at, title, entry);
      entry.pages.push(page);
    } else if (page) {
      page.lines.push({ at, text: line });
    } else if (line) {
      fail(at, '内容要写在三级语言标题下面');
    }
  }
  if (entry) entries.push(finishEntry(entry, picture));
  return entries;
}

function published(entry: ChangelogEntry) {
  return {
    version: entry.version,
    ...(entry.date === null ? {} : { date: entry.date }),
    notes: entry.notes,
  };
}

/**
 * 到 `upto` 为止的累计日志文本，前端包自带的副本与发行附件是同一份。生成后按读日志的同一套代码读回，
 * 内容对不上或超出大小上限就报错。
 */
export function changelogJson(entries: readonly ChangelogEntry[], upto: string): string {
  const kept = entries.filter((entry) => (compareVersions(entry.version, upto) ?? 1) <= 0);
  const text =
    JSON.stringify({ format: CHANGELOG_FORMAT, entries: kept.map(published) }, null, 2) + '\n';
  if (new TextEncoder().encode(text).length > CHANGELOG_LIMIT)
    throw new Error(`更新日志超过 ${CHANGELOG_LIMIT} 字节`);
  const expected = kept.map(({ version, date, notes }) => ({ version, date, notes }));
  if (JSON.stringify(readChangelog(text)) !== JSON.stringify(expected))
    throw new Error('读回的更新日志与生成的不一致');
  return text;
}

/** 发行页正文：每种语言一段 Markdown，zh-CN、en 排在前面。 */
export function releaseNotes(entry: SourceEntry): Record<string, string> {
  const notes: Record<string, string> = {};
  for (const language of ['zh-CN', 'en', ...Object.keys(entry.notes)]) {
    const page = entry.notes[language];
    if (!page || Object.hasOwn(notes, language)) continue;
    const blocks = [`### ${page.title}`];
    if (page.summary) blocks.push(page.summary);
    const plain = entry.plain[language];
    if (plain) blocks.push(plain);
    if (!plain && page.items.length)
      blocks.push(
        page.items
          .map((item) => `- **${item.title}**${item.text ? ` ${item.text}` : ''}`)
          .join('\n'),
      );
    if (!plain && page.fixes.length)
      blocks.push(
        `#### ${page.fixesTitle ?? 'Fixes'}`,
        page.fixes.map((fix) => `- ${fix}`).join('\n'),
      );
    notes[language] = blocks.join('\n\n');
  }
  return notes;
}
