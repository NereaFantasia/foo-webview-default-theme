// 下载文件的命名：Title Formatting 模式由宿主逐段求值，这里只管分段与拼成合法路径

/** 文件名与文件夹的预设模式；自定义时用用户写的模式 */
export const FILE_PATTERNS = {
  numberTitle: '$if($greater(%discnumber%,1),%discnumber%-,)[%tracknumber% ]%title%',
  title: '%title%',
  artistTitle: '[%artist% - ]%title%',
  titleArtist: '%title%[ - %artist%]',
} as const;

export const FOLDER_PATTERNS = {
  none: '',
  artist: '%album artist%',
  artistAlbum: '%album artist%\\[%album%]',
} as const;

/** 宿主拒绝比这更长的路径 */
export const PATH_LIMIT = 259;

const FORBIDDEN = '<>:"/\\|?*';
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** 要逐段求值的模式，末段是文件名。按段求值，字段值里的斜杠不会建出文件夹 */
export function patternSegments(folder: string, file: string): string[] {
  return [...folder.split('\\').filter((part) => part.trim()), file];
}

/** 把一段求值结果改成可用的文件名；只有空白时为空串 */
export function safeSegment(value: string): string {
  const clean = Array.from(value, (char) => (char < ' ' || FORBIDDEN.includes(char) ? '_' : char))
    .join('')
    .trim()
    .replace(/\.+$/, '_');
  return DEVICE_NAME.test(clean) ? `_${clean}` : clean;
}

/** 截掉末尾一个字符，不拆代理对，也不留下结尾的点与空格 */
function shorten(part: string): string {
  const cut = part.slice(0, /[\uD800-\uDBFF].$/.test(part) ? -2 : -1);
  return cut.replace(/[. ]+$/, '');
}

/**
 * 下载文件的完整路径。超长时反复截最长的一段；截到放不下时为 null。
 * `copy` 大于 1 时文件名带「 (n)」
 */
export function downloadPath(
  root: string,
  segments: readonly string[],
  extension: string,
  copy = 1,
): string | null {
  const base = root.replace(/[\\/]+$/, '');
  const parts = segments.slice(0, -1).map(safeSegment).filter(Boolean);
  parts.push(safeSegment(segments.at(-1) ?? '') || '_');
  const suffix = `${copy > 1 ? ` (${copy})` : ''}.${extension}`;
  const join = () => `${[base, ...parts].join('\\')}${suffix}`;
  while (join().length > PATH_LIMIT) {
    const longest = parts.reduce((at, part, i) => (part.length >= parts[at]!.length ? i : at), 0);
    const next = shorten(parts[longest]!);
    if (!next) return null;
    parts[longest] = next;
  }
  return join();
}

/** 与 `path` 同名、扩展名换成 `extension` 的路径；`copy` 同 `downloadPath`，超长时为 null */
export function pathBeside(path: string, extension: string, copy = 1): string | null {
  const stem = path.replace(/\.[^.\\]+$/, '');
  const beside = `${stem}${copy > 1 ? ` (${copy})` : ''}.${extension}`;
  return beside.length > PATH_LIMIT ? null : beside;
}
