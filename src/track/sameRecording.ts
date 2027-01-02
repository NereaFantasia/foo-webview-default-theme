import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { simplifyChars } from '../kit/simplifiedChars.ts';
import type { MusicAlbum, MusicArtistCredit, MusicTrack } from '../server/musicObjects.ts';

// 不同平台的同一首歌、同一张专辑：几个平台合在一起列出时据此去重，也用来在别的平台上找同一首

/** 比较用的写法：统一全半角、繁简与大小写，去掉拉丁字母上的符号、空白与标点。只有标点的名字保留标点 */
function folded(text: string): string {
  const plain = text.normalize('NFKD').replace(/(?<=\p{sc=Latin})\p{M}+/gu, '');
  const unified = simplifyChars(plain.normalize('NFKC')).toLowerCase().trim();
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
  ['japanese', /\b(?:jpn?|japan(?:ese)?)[\s.-]*(?:ver\b|version|edition)|日[文语本]版/],
];
/** 其余的版本说明按原文比，如 Taylor's Version、Radio Edit、TV Size、女声版 */
const OTHER_VERSION = /version|\bver\b|\bedit\b|\bsize\b|版|sped|slowed|reprise|extended/;
const FEATURING = /^(?:feat|ft|featuring|with)\b/;
/** 只说明介质，内容与原版相同 */
const PRESSING = /黑胶|\bvinyl\b/;
/** 这几种版本说明不表示另一种录音 */
const PLAIN_VERSION = /^cover$|官方|正式版|完整版|主题|插曲|片[头尾]曲/;
/** 最里面一层括号 */
const BRACKETED = /[([【<]([^()[\]【】<>]*)[)\]】>]/g;

/** 有名字的作品：曲目或专辑 */
type Titled = Pick<MusicTrack, 'title' | 'aliases'>;

export interface Title {
  /** 去掉译名、客串与版本说明后的名字 */
  readonly name: string;
  /** `name` 再去掉附在中文、日文或韩文后面的外文名，如「拂晓 Proi Proi」里的后半 */
  readonly native: string;
  /** 括号里与破折号后除客串、介质与版本以外的文字：译名、外文名，也可能是「电影主题曲」一类的说明 */
  readonly notes: readonly string[];
  /** 版本说明，按类归一后排好序 */
  readonly versions: string;
  /** 整个标题，只去掉 Apple 给单曲与 EP 加的后缀 */
  readonly whole: string;
}

const RELEASE_SUFFIX = /\s-\s(?:single|ep)$/;
const hasLetters = (text: string) => /[^\p{P}\p{S}\s]/u.test(text);
const EAST_ASIAN = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}';
const FOREIGN_TAIL = new RegExp(
  `^(.*[${EAST_ASIAN}][\\d\\s!?~]*?)\\s*([a-z][^${EAST_ASIAN}]{2,})$`,
  'u',
);

/** 去掉附在中文、日文或韩文后面的外文名；后面那段是版本说明或卷号时不动 */
function withoutForeignTail(text: string): string {
  const [, native, foreign = ''] = FOREIGN_TAIL.exec(text.trim()) ?? [];
  if (!native || /^i+$/.test(foreign) || readTitle(`_ (${foreign})`).versions) return text;
  return native;
}

/**
 * 比标题用的写法。括号里与破折号后的译名、客串艺人与介质不计，版本说明计入：
 * 「orion (猎户座)」与「orion」相同，「晴天 (Live)」与「晴天」不同
 */
export function readTitle(title: string): Title {
  const text = simplifyChars(title.normalize('NFKC')).toLowerCase().replace(RELEASE_SUFFIX, '');
  const versions = new Set<string>();
  const notes: string[] = [];
  const note = (_: string, content: string) => {
    if (FEATURING.test(content.trim()) || PRESSING.test(content)) return ' ';
    const known = VERSIONS.filter(([, pattern]) => pattern.test(content));
    for (const [name] of known) versions.add(name);
    if (!known.length) {
      if (OTHER_VERSION.test(content)) versions.add(folded(content));
      else if (content.trim()) notes.push(folded(content));
    }
    return ' ';
  };
  let open = text;
  // 括号会套着括号，如「(feat. YUQI ((G)I-DLE))」，从里往外去
  for (let last = ''; last !== open;) {
    last = open;
    open = open.replace(BRACKETED, note);
  }
  const spaced = open
    .replace(/(?:\s-\s|-(?=live\b))(.+)$/, note)
    .replace(/\s-([^-]+)-\s*$/, note)
    .replace(/_(inst(?:rumental)?|off ?vocal)$/, note)
    .replace(/\s(?:feat|ft|featuring)\b.*$/, '');
  const bare = spaced.replace(/\s+/g, '');
  // 全在括号里的标题没有别的名字可比
  if (!bare) {
    const whole = folded(text);
    return { name: whole, native: whole, notes: [], versions: '', whole };
  }
  return {
    name: folded(bare),
    native: folded(withoutForeignTail(spaced)),
    notes,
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
function shareTitle(a: Titled, b: Titled, same: (left: Title, right: Title) => boolean): boolean {
  const [[left, ...leftAliases], [right, ...rightAliases]] = [titlesOf(a), titlesOf(b)];
  return (
    same(left, right) ||
    leftAliases.some((alias) => same(alias, right)) ||
    rightAliases.some((alias) => same(left, alias))
  );
}
const sameName = (a: Title, b: Title) => a.name === b.name;
const sameWhole = (a: Title, b: Title) => a.whole === b.whole;
/** 只有一边附着外文名。两边都附着而外文名不同的，多半是两首 */
const sameNative = (a: Title, b: Title) => a.native === b.name || a.name === b.native;

/** 标题相同，版本说明也相同；别名与译名也算 */
export function sameTitle(a: Titled, b: Titled): boolean {
  return titlesOf(a)[0].versions === titlesOf(b)[0].versions && shareTitle(a, b, sameName);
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

/**
 * 一组名字全是拉丁字母、另一组都不是：可能是外文名与本名，如 YUQI 与宋雨琦。只有数字的名字看不出是哪种
 * 文字，有这样的名字时为假
 */
export function differInScript(a: readonly string[], b: readonly string[]): boolean {
  const names = [a, b].map((group) => group.map(folded));
  if (names.some((group) => !group.length || group.some((name) => /^\d*$/.test(name))))
    return false;
  const [left, right] = names.map((group) => group.map((name) => LATIN_NAME.test(name))) as [
    boolean[],
    boolean[],
  ];
  return left.every(Boolean) ? !right.some(Boolean) : right.every(Boolean) && !left.some(Boolean);
}

/** 同一录音在各平台的时长最多相差这么多，毫秒 */
const DURATION_SLACK_MS = 3000;
/** 曲名的写法不同时，两边的时长最多相差这么多，毫秒。QQ 音乐的时长只精确到秒 */
const CLOSE_SLACK_MS = 1500;
/** 艺人只能靠时长认时，两边的时长最多相差这么多，毫秒 */
const EXACT_SLACK_MS = 1000;

const durationGap = (a: MusicTrack, b: MusicTrack) =>
  a.durationMs === null || b.durationMs === null ? null : Math.abs(a.durationMs - b.durationMs);

/** 说明另一种录音的版本；只写着翻唱、正式版的不算 */
const otherVersions = (item: Titled) =>
  titlesOf(item)[0]
    .versions.split('\n')
    .filter((name) => !PLAIN_VERSION.test(name))
    .join('\n');

/**
 * 曲名与版本相同，时长相差不到 3 秒，有一边没给时长时不比时长。时长几乎一样时，只有一边附着外文名的也算。
 * 不比艺人，两边已知是同一位艺人的作品时用
 */
export function sameWork(a: MusicTrack, b: MusicTrack): boolean {
  const gap = durationGap(a, b);
  if (gap !== null && gap >= DURATION_SLACK_MS) return false;
  if (otherVersions(a) !== otherVersions(b)) return false;
  return (
    shareTitle(a, b, sameName) ||
    (gap !== null && gap < CLOSE_SLACK_MS && shareTitle(a, b, sameNative))
  );
}

/**
 * 可能是同一首歌的本名与译名，如「너의 의미」与「Meaning of You」：一边全是拉丁字母，另一边不是，时长几乎一样。
 * 同一位艺人也会有碰巧一样长的歌，只用在按曲名搜到的前几条与同时发行的单曲里。`slackMs` 是时长最多差多少
 */
export function translatedWork(
  a: MusicTrack,
  b: MusicTrack,
  slackMs: number = CLOSE_SLACK_MS,
): boolean {
  const gap = durationGap(a, b);
  return (
    gap !== null &&
    gap <= slackMs &&
    otherVersions(a) === otherVersions(b) &&
    differInScript([titlesOf(a)[0].name], [titlesOf(b)[0].name])
  );
}

/**
 * 同一首歌：`sameWork`，并且至少一位艺人相同。
 * 两边的署名分别是外文名与本名时认不出艺人，改为要求时长相差不到 1 秒
 */
export function sameTrack(a: MusicTrack, b: MusicTrack): boolean {
  if (!sameWork(a, b)) return false;
  if (shareArtist(a.artists, b.artists)) return true;
  const gap = durationGap(a, b);
  const names = (credits: Credits) =>
    credits.flatMap(({ name, aliases = [] }) => [name, ...aliases]);
  return gap !== null && gap < EXACT_SLACK_MS && differInScript(names(a.artists), names(b.artists));
}

/** 整个标题相同，别名与译名也算；不比艺人 */
export const sameAlbumTitle = (a: MusicAlbum, b: MusicAlbum) => shareTitle(a, b, sameWhole);

/** 标题写明是没有人声的版本：伴奏、Instrumental、Off Vocal 等 */
export const isInstrumentalTitle = (title: string) =>
  readTitle(title).versions.split('\n').includes('instrumental');

/** 说明用途与载体的词，许多专辑的标题都有 */
const RELEASE_WORDS =
  /(?:original\s*)?(?:motion picture\s*|game\s*)?sound\s?tracks?|\bost(?![a-z])|(?:オリジナル[\s・]*)?サウンド[\s・]*トラック|(?:影视|电视|网|电影|动画|游戏|剧)*原声(?:音乐)?(?:带|大碟|专辑|ep|集)*|(?:(?:影视|电视|网络?|电影|动画|游戏|手游)?剧?《[^》]*》[^\s《]{0,12})?(?:主题曲|片[头尾]曲|插曲)/g;
/** 括号里只写着分卷，如「(下篇)」「(Part 2)」 */
const PART_NOTE = /^(?:part|pt|vol|disc|cd)?\.?\s*(\d+|[上中下])[篇集卷部]?$/;
/** 只多出分卷号；首卷常不写「1」，不算 */
const OTHER_VOLUME = /^(?!1$)(?:\d|[上中下]|i{1,3}$)+$/;

/** 几位艺人的名字与别名，长的在前：从标题里去掉名字时，长的可能包含短的 */
export const namesOf = (credits: Credits): readonly string[] =>
  credits
    .flatMap(({ name, aliases = [] }) => [name, bareName(name), ...aliases])
    .sort((a, b) => b.length - a.length);

/** 同一位艺人的专辑标题，去掉各平台写法不一的部分 */
export interface ReleaseTitle {
  /** 去掉艺人名、套话与附注后的写法，保留分卷 */
  readonly core: string;
  /** `core` 再去掉附着的外文名 */
  readonly native: string;
  readonly versions: string;
  /** 同 `Title.whole` */
  readonly whole: string;
}

/** 读同一位艺人的专辑标题，`names` 见 `namesOf` */
export function readRelease(title: string, names: readonly string[]): ReleaseTitle {
  /** 去掉 `part`；去掉后没有剩下文字时不动 */
  const without = (text: string, part: string | RegExp) => {
    const rest = text.replaceAll(part, ' ');
    return hasLetters(rest) ? rest : text;
  };
  let text = simplifyChars(title.normalize('NFKC'))
    .toLowerCase()
    .replace(/\s(?:[-–—]\s)?(?:single|ep)$/, '')
    .replace(/vol(?:ume)?\.?\s*(?=\d)/g, ' ');
  const bare = text.replace(
    /[([【]([^)\]】]*)[)\]】]/g,
    (_, note: string) => PART_NOTE.exec(note)?.[1] ?? ' ',
  );
  // 名字只有符号时保留符号，全在括号里时保留括号里的
  const symbols = hasLetters(bare) ? '' : bare.trim();
  text = without(hasLetters(bare) ? bare : text, RELEASE_WORDS).trim();
  const nameless = (written: string) =>
    names
      .map(folded)
      .filter((name) => name.length > 1)
      .reduce((rest, name) => rest.replaceAll(name, '') || rest, folded(written));
  const { versions, whole } = readTitle(title);
  const kept = versions.split('\n').filter((name) => !PLAIN_VERSION.test(name));
  return {
    core: symbols || nameless(text),
    native: symbols || nameless(withoutForeignTail(text)),
    versions: kept.join('\n'),
    whole,
  };
}

/** 一张专辑的标题与别名，标题在前 */
export const readReleases = (
  { title, aliases = [] }: Titled,
  names: readonly string[],
): readonly ReleaseTitle[] => [title, ...aliases].map((text) => readRelease(text, names));

/**
 * 两个专辑标题有多像，从 0 到 1：1 是写法相同，中间的是一个包含另一个，值是较短的占比。
 * 版本不同，或只差分卷号的，是两张专辑，为 0
 */
export function titleLikeness(a: ReleaseTitle, b: ReleaseTitle): number {
  if (a.whole === b.whole) return 1;
  if (a.versions !== b.versions) return 0;
  if (a.core === b.core || a.native === b.core || a.core === b.native) return 1;
  const ordered = a.native.length < b.native.length;
  const short = ordered ? a.native : b.native;
  const long = ordered ? b.native : a.native;
  if (!long.includes(short) || short.length < (/^[a-z\d]+$/.test(short) ? 4 : 2)) return 0;
  return OTHER_VOLUME.test(long.replace(short, '')) ? 0 : short.length / long.length;
}

/** 两张专辑的标题有多像，同 `titleLikeness`；别名与译名也算，别名之间不互相比，原因见 `shareTitle` */
export function releaseLikeness(a: readonly ReleaseTitle[], b: readonly ReleaseTitle[]): number {
  let best = 0;
  // 两份名单逐对比时要算几十万次，所以不分配数组
  for (let i = 0; i < a.length; i += 1)
    for (let j = 0; j < (i ? 1 : b.length); j += 1)
      best = Math.max(best, titleLikeness(a[i]!, b[j]!));
  return best;
}

/** 两张专辑的标题只有各平台的写法不同。不比艺人，两边已知是同一位艺人的作品时用 */
export function sameRelease(a: MusicAlbum, b: MusicAlbum): boolean {
  const names = namesOf([...a.artists, ...b.artists]);
  return releaseLikeness(readReleases(a, names), readReleases(b, names)) === 1;
}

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
