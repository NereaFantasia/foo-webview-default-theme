import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { simplifyChars } from '../kit/simplifiedChars.ts';
import type { MusicAlbum, MusicArtistCredit, MusicTrack } from '../server/musicObjects.ts';

// 不同平台的同一首歌、同一张专辑：几个平台合在一起列出时据此去重，也用来在别的平台上找同一首

/** 比较用的写法：统一全半角、繁简与大小写，去掉空白、标点与符号。只有标点的名字保留标点 */
function folded(text: string): string {
  const unified = simplifyChars(text.normalize('NFKC')).toLowerCase().trim();
  return unified.replace(/[\p{P}\p{S}\s]+/gu, '') || unified;
}

/** 两种写法指同一种版本时按同一个名字比，如 Live 与现场版 */
const VERSIONS: readonly (readonly [name: string, pattern: RegExp])[] = [
  ['live', /\blive\b|现场|演唱会|音乐会/],
  ['instrumental', /\binst(?:rumentals?)?\b|off ?vocal|karaoke|カラオケ|accompaniment|伴奏|纯音乐/],
  ['remix', /remix|\bmix\b|\bdj\b|混音/],
  ['acoustic', /acoustic|unplugged|不插电/],
  ['demo', /\bdemo\b|小样/],
  ['cover', /\bcover\b|翻唱|翻自/],
];
/** 其余的版本说明按原文比，如 Taylor's Version、Radio Edit、TV Size、女声版 */
const OTHER_VERSION = /version|\bver\b|\bedit\b|\bsize\b|版|sped|slowed|reprise|extended/;
const FEATURING = /^(?:feat|ft|featuring|with)\b/;
/** 只说明介质，内容与原版相同 */
const PRESSING = /黑胶|\bvinyl\b/;

/** 有名字的作品：曲目或专辑 */
type Titled = Pick<MusicTrack, 'title' | 'aliases'>;

export interface Title {
  /** 去掉译名、客串与版本说明后的名字 */
  readonly name: string;
  /** 版本说明，按类归一后排好序 */
  readonly versions: string;
  /** 整个标题，只去掉 Apple 给单曲与 EP 加的后缀 */
  readonly whole: string;
}

const RELEASE_SUFFIX = /\s-\s(?:single|ep)$/;
const hasLetters = (text: string) => /[^\p{P}\p{S}\s]/u.test(text);

/**
 * 比标题用的写法。括号里与破折号后的译名、客串艺人与介质不计，版本说明计入：
 * 「orion (猎户座)」与「orion」相同，「晴天 (Live)」与「晴天」不同
 */
export function readTitle(title: string): Title {
  const text = simplifyChars(title.normalize('NFKC')).toLowerCase().replace(RELEASE_SUFFIX, '');
  const versions = new Set<string>();
  const note = (_: string, content: string) => {
    if (FEATURING.test(content.trim()) || PRESSING.test(content)) return ' ';
    const known = VERSIONS.filter(([, pattern]) => pattern.test(content));
    for (const [name] of known) versions.add(name);
    if (!known.length && OTHER_VERSION.test(content)) versions.add(folded(content));
    return ' ';
  };
  const bare = text
    .replace(/[([【]([^)\]】]*)[)\]】]/g, note)
    .replace(/(?:\s-\s|-(?=live\b))(.+)$/, note)
    .replace(/_(inst(?:rumental)?|off ?vocal)$/, note)
    .replace(/\s(?:feat|ft|featuring)\b.*$/, '')
    .replace(/\s+/g, '');
  // 全在括号里的标题没有别的名字可比
  if (!bare) return { name: folded(text), versions: '', whole: folded(text) };
  return {
    name: folded(bare),
    versions: [...versions].sort().join('\n'),
    // 名字只有符号时保留符号，免得「■ (配信版)」与「△ (配信版)」只剩下版本说明
    whole: hasLetters(bare) ? folded(text) : text.replace(/\s+/g, ''),
  };
}

/** 逐张比专辑时同一个标题要比上百次，读过的留着 */
const titles = new WeakMap<Titled, readonly [own: Title, ...aliases: Title[]]>();

function titlesOf(item: Titled): readonly [own: Title, ...aliases: Title[]] {
  let read = titles.get(item);
  if (!read) {
    read = [readTitle(item.title), ...(item.aliases ?? []).map(readTitle)];
    titles.set(item, read);
  }
  return read;
}

/**
 * 两个标题有一种写法相同：标题对标题，或一边的标题对另一边的别名。别名不互相比，
 * 平台会在别名里写「电影主题曲」一类的说明，不同的作品可能写得一样
 */
function shareTitle(a: Titled, b: Titled, key: 'name' | 'whole'): boolean {
  const [[left, ...leftAliases], [right, ...rightAliases]] = [titlesOf(a), titlesOf(b)];
  return (
    left[key] === right[key] ||
    leftAliases.some((alias) => alias[key] === right[key]) ||
    rightAliases.some((alias) => alias[key] === left[key])
  );
}

/** 标题相同，版本说明也相同；别名与译名也算 */
export function sameTitle(a: Titled, b: Titled): boolean {
  return titlesOf(a)[0].versions === titlesOf(b)[0].versions && shareTitle(a, b, 'name');
}

/** 标题写明是黑胶版。平台另外列出原版，黑胶版的曲目多半已下架 */
export const isPressing = ({ title }: Titled) => PRESSING.test(title.toLowerCase());

type Credits = readonly Pick<MusicArtistCredit, 'name' | 'aliases'>[];

/** 去掉名字末尾括号里的外文名：QQ 音乐把它写进署名，如「凋叶棕 (without leaf)」 */
export const bareName = (name: string) => name.replace(/(?<=\S)\s*[(（][^()（）]+[)）]$/, '');

/**
 * 比艺人名用的写法：统一全半角、繁简、大小写与几种标点的变体，去掉空白。其余标点与符号保留，
 * 冒名的账号常在真名后面缀一个，如「周杰伦.」与「周杰伦♚」
 */
const nameKey = (name: string) =>
  simplifyChars(name.normalize('NFKC'))
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[‘’`´]/g, "'")
    .replace(/[•‧・∙]/g, '·')
    .replace(/[‐-―−]/g, '-');

const mainNames = (credits: Credits) =>
  new Set(credits.flatMap(({ name }) => [nameKey(name), nameKey(bareName(name))]));
const aliasNames = (credits: Credits) =>
  new Set(credits.flatMap(({ aliases = [] }) => aliases.map(nameKey)));
const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  [...a].some((name) => name !== '' && b.has(name));

/** 两组署名里至少有一位名字相同，不看别名 */
export const shareName = (a: Credits, b: Credits) => overlap(mainNames(a), mainNames(b));

/**
 * 两组署名里至少有一位相同：名字相同，或一边的名字是另一边的别名。别名由平台上的账号自己填，
 * 可能是冒名的，要核实时见 `ElsewhereService`
 */
export function shareArtist(a: Credits, b: Credits): boolean {
  return (
    shareName(a, b) || overlap(aliasNames(a), mainNames(b)) || overlap(mainNames(a), aliasNames(b))
  );
}

const LATIN_NAME = /^[\p{Script=Latin}\d]+$/u;

/** 一组署名全是拉丁字母、另一组都不是：可能是同一位艺人的外文名与本名，如 YUQI 与宋雨琦 */
function differInScript(a: Credits, b: Credits): boolean {
  const latin = (credits: Credits) =>
    credits
      .flatMap(({ name, aliases = [] }) => [name, ...aliases])
      .map((name) => LATIN_NAME.test(folded(name)));
  const [left, right] = [latin(a), latin(b)];
  if (!left.length || !right.length) return false;
  return left.every(Boolean) ? !right.some(Boolean) : right.every(Boolean) && !left.some(Boolean);
}

/** 同一录音在各平台的时长最多相差这么多，毫秒 */
const DURATION_SLACK_MS = 3000;
/** 艺人只能靠时长认时，两边的时长最多相差这么多，毫秒 */
const EXACT_SLACK_MS = 1000;

const durationGap = (a: MusicTrack, b: MusicTrack) =>
  a.durationMs === null || b.durationMs === null ? null : Math.abs(a.durationMs - b.durationMs);

/** 曲名相同，时长相差不到 3 秒，有一边没给时长时不比时长。不比艺人，两边已知是同一位艺人的作品时用 */
export function sameWork(a: MusicTrack, b: MusicTrack): boolean {
  const gap = durationGap(a, b);
  return (gap === null || gap < DURATION_SLACK_MS) && sameTitle(a, b);
}

/**
 * 同一首歌：`sameWork`，并且至少一位艺人相同。
 * 两边的署名分别是外文名与本名时认不出艺人，改为要求时长相差不到 1 秒
 */
export function sameTrack(a: MusicTrack, b: MusicTrack): boolean {
  if (!sameWork(a, b)) return false;
  if (shareArtist(a.artists, b.artists)) return true;
  const gap = durationGap(a, b);
  return gap !== null && gap < EXACT_SLACK_MS && differInScript(a.artists, b.artists);
}

/** 标题写明是没有人声的版本：伴奏、Instrumental、Off Vocal 等 */
export const isInstrumentalTitle = (title: string) =>
  readTitle(title).versions.split('\n').includes('instrumental');

/** 整个标题相同，别名与译名也算；不比艺人 */
export const sameAlbumTitle = (a: MusicAlbum, b: MusicAlbum) => shareTitle(a, b, 'whole');

/** 比专辑标题，但不计版本说明以外的括号。「夢 (梦)」与「夢」相同，「(上)」与「(下)」也分不出，用在宁可漏掉的地方 */
export const likeAlbumTitle = (a: MusicAlbum, b: MusicAlbum) =>
  sameAlbumTitle(a, b) || sameTitle(a, b);

/** 同一张专辑：标题相同、至少一位艺人相同。标题里的括号都计入，「(上)」与「(下)」是两张 */
export function sameAlbum(a: MusicAlbum, b: MusicAlbum): boolean {
  return sameAlbumTitle(a, b) && shareArtist(a.artists, b.artists);
}

/** 媒体库曲目里的艺人字段按这些写法拆成几位 */
const ARTIST_SEPARATORS = /[,&;/]| feat\.? /i;

/** 同一首歌：曲名相同（不分大小写），媒体库的艺人至少一位出现在在线曲目的艺人里，时长相差不到 2 秒 */
export function sameSong(local: LibraryTrackPartial, online: MusicTrack): boolean {
  const title = (local.title ?? '').toLowerCase();
  if (!title || title !== online.title.toLowerCase() || online.durationMs === null) return false;
  if (Math.abs((local.duration ?? 0) * 1000 - online.durationMs) >= 2000) return false;
  const credited = online.artists.map((artist) => artist.name.toLowerCase()).join('\n');
  return (local.artist ?? '')
    .toLowerCase()
    .split(ARTIST_SEPARATORS)
    .some((part) => part.trim() !== '' && credited.includes(part.trim()));
}
