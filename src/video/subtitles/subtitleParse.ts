/** 一条字幕。起止是视频文件时间轴上的秒；正文是 WebVTT 的 cue 文本，只含 `<i>`、`<b>`、`<u>` 三种标签 */
export interface SubtitleCue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** ASS 与 SSA 都按 `ass` 解析，只取文字 */
export type SubtitleFormat = 'srt' | 'vtt' | 'ass';

export const SUBTITLE_EXTENSIONS = ['srt', 'vtt', 'ass', 'ssa'] as const;

export function subtitleFormatOf(name: string): SubtitleFormat | null {
  const extension = /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase();
  if (extension === 'srt' || extension === 'vtt') return extension;
  return extension === 'ass' || extension === 'ssa' ? 'ass' : null;
}

/** 有 BOM 按 BOM；没有时先按 UTF-8 严格解码，不合法再按 GB18030，旧的中文字幕多是这种编码 */
export function decodeSubtitle(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

/** `[h:]mm:ss.fff`，毫秒位也可以用逗号；ASS 的 `h:mm:ss.cc` 同样适用 */
function seconds(clock: string): number {
  return clock
    .replace(',', '.')
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0);
}

const TIMING =
  /^\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}[.,]\d{1,3})/;

/** 去掉 SRT 里常见的 `{\an8}` 覆盖码与 `<font>` 这类标签 */
function plainMarkup(text: string): string {
  return text.replace(/\{\\[^}]*\}/g, '').replace(/<(?!\/?[ibu]>)[^>]*>/gi, '');
}

/** SRT 与 WebVTT：时间行之后到空行为止是正文；序号、cue 标识、文件头与 NOTE 块没有时间行，自然跳过 */
function parseBlocks(text: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (let at = 0; at < lines.length; at += 1) {
    const timing = TIMING.exec(lines[at] ?? '');
    if (!timing?.[1] || !timing[2]) continue;
    const body: string[] = [];
    while (at + 1 < lines.length && (lines[at + 1] ?? '').trim() !== '') {
      at += 1;
      body.push(lines[at] ?? '');
    }
    const start = seconds(timing[1]);
    const end = seconds(timing[2]);
    const cueText = plainMarkup(body.join('\n')).trim();
    if (cueText && end > start) cues.push({ start, end, text: cueText });
  }
  return cues;
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** ASS、SSA：只读 `[Events]` 里的 Dialogue 行，按 Format 行找列；正文是最后一列，可以含逗号 */
function parseAss(text: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let events = false;
  let columns: string[] | null = null;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      events = line.toLowerCase() === '[events]';
      columns = null;
      continue;
    }
    const colon = line.indexOf(':');
    if (!events || colon < 0) continue;
    const kind = line.slice(0, colon).trim().toLowerCase();
    const rest = line.slice(colon + 1).trim();
    if (kind === 'format') {
      columns = rest.split(',').map((column) => column.trim().toLowerCase());
      continue;
    }
    if (kind !== 'dialogue' || !columns) continue;
    const parts = rest.split(',');
    const values = [
      ...parts.slice(0, columns.length - 1),
      parts.slice(columns.length - 1).join(','),
    ];
    const at = (column: string) => values[columns?.indexOf(column) ?? -1] ?? '';
    const body = at('text');
    // 绘图模式的行是矢量图形的指令，不是文字
    if (/\{[^}]*\\p[1-9]/.test(body)) continue;
    const cueText = escapeText(
      body
        .replace(/\{[^}]*\}/g, '')
        .replace(/\\N/gi, '\n')
        .replace(/\\h/g, ' '),
    ).trim();
    const start = seconds(at('start').trim());
    const end = seconds(at('end').trim());
    if (cueText && end > start) cues.push({ start, end, text: cueText });
  }
  return cues;
}

/** 认不出的行与时间不合法的条目直接丢掉；一条都没有时答空表 */
export function parseSubtitles(text: string, format: SubtitleFormat): SubtitleCue[] {
  return format === 'ass' ? parseAss(text) : parseBlocks(text);
}

/** 文件名里表示语言的常见写法；null 表示这一段不是语言（`sdh` 会被 Intl 认成南库尔德语） */
const LANGUAGE_ALIASES: Readonly<Record<string, string | null>> = {
  chs: 'zh-Hans',
  sc: 'zh-Hans',
  gb: 'zh-Hans',
  简体: 'zh-Hans',
  简中: 'zh-Hans',
  cht: 'zh-Hant',
  tc: 'zh-Hant',
  big5: 'zh-Hant',
  繁体: 'zh-Hant',
  繁體: 'zh-Hant',
  繁中: 'zh-Hant',
  sdh: null,
  und: null,
};

/**
 * 字幕文件名里视频主名之后、扩展名之前的语言标签，如 `片名.zh-CN.srt`、`片名.chs.ass`、`片名.eng.forced.srt`；
 * 认不出时为 null。`stem` 是视频文件去掉扩展名的名字；文件名不以它开头时，跳过文件名的第一段
 */
export function subtitleLanguage(name: string, stem: string): string | null {
  const base = name.replace(/\.[^.]+$/, '');
  const middle = base.toLowerCase().startsWith(`${stem.toLowerCase()}.`)
    ? base.slice(stem.length + 1)
    : base.split('.').slice(1).join('.');
  for (const segment of middle.split('.')) {
    const key = segment.toLowerCase();
    if (key in LANGUAGE_ALIASES) {
      const alias = LANGUAGE_ALIASES[key];
      if (alias) return alias;
      continue;
    }
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(segment)) continue;
    try {
      const [tag] = Intl.getCanonicalLocales(segment);
      const known = tag && new Intl.DisplayNames(['en'], { type: 'language' }).of(tag);
      if (tag && known && known !== tag) return tag;
    } catch {
      // 不是合法的语言标签
    }
  }
  return null;
}

/** 与界面语言的接近程度：语言与书写系统都相同为 2，只有语言相同为 1，其余为 0 */
export function languageScore(language: string | null, locale: string): number {
  if (!language) return 0;
  try {
    const mine = new Intl.Locale(language).maximize();
    const ui = new Intl.Locale(locale).maximize();
    if (mine.language !== ui.language) return 0;
    return mine.script === ui.script ? 2 : 1;
  } catch {
    return 0;
  }
}
