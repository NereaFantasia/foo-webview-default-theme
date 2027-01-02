import { simplifyChars } from '../kit/simplifiedChars.ts';
import { readTitle } from '../track/sameRecording.ts';
import { lineText, type LyricsContent } from './lyricsText.ts';

/** 认首行「曲名 - 歌手」用的名字：标签里的与歌词来源给的写法可能不同，都列上 */
export interface CreditNames {
  readonly titles: readonly string[];
  readonly artists: readonly string[];
}

/** 冒号与它前面的名目 */
const LABEL = /^([^:：]{1,60})[:：]/;
/** 名目里有这些词就是制作名单。单个字的名目要独立成词，「她唱：」不算 */
const ROLE = new RegExp(
  [
    '作词|填词|歌词|词曲|作曲|谱曲|编曲|改编|原曲|歌曲|音乐|编写|编程|编配|配器',
    '[演原翻合伴主领独对配和]唱|演奏|歌手|艺人|人声|和声|和音|口白|旁白|念白',
    '制作|监制|混音|混缩|母带|录音|录制|后期|调音|调教|调校|音频|工程|剪辑',
    '吉他|贝斯|鼓手|架子鼓|打击乐|钢琴|键盘|弦乐|提琴|管乐|合成器|萨克斯|小号|长号|圆号|竖琴|二胡|古筝|琵琶|笛子|唢呐|口琴|乐队|乐团|乐手|指挥',
    '统筹|策划|企划|出品|发行|营销|推广|宣传|运营|经纪|版权|著作权|厂牌|公司|工作室|协力|协助|鸣谢|感谢',
    '封面|海报|视觉|美术|设计|画师|插画|题字|视频|导演|摄影|灯光|舞台|舞蹈|舞团|造型|化妆|总监|指导|翻译|字幕',
    '(?<!\\p{sc=Han})[词曲编唱录混鼓笛箫](?!\\p{sc=Han})',
    '\\b(?:by|op|sp|cp|isrc|lyrics?|lyricists?|music|songwriters?|writers?|composers?|arrangers?|arrangements?|producers?|production|engineers?|mix(?:ing|ed|er)?|master(?:ing|ed)?|record(?:ing|ed)?|vocals?|vocalists?|chorus|guitars?|bass|drums?|percussion|piano|keyboards?|strings?|violins?|viola|cello|synth(?:esizers?)?|programming|artwork|labels?|publishers?|studios?|assistants?|directors?|performers?|artists?)\\b',
  ].join('|'),
  'iu',
);
/** 版权与平台的声明，没有名目 */
const NOTICE = /未经.*(?:许可|授权|不得)|不得翻唱|版权所有|翻版必究|没有填词的|享有本/;
/** 从两端往里找时，连着这么多行认不出就停 */
const MISSES = 3;

const plain = (text: string) =>
  simplifyChars(text.normalize('NFKC'))
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');

/** 「曲名 - 歌手」。次序相反或连字符两边没有空格时，歌手也要对得上 */
function isHeading(text: string, titles: ReadonlySet<string>, artists: readonly string[]): boolean {
  const title = (part: string) => titles.has(readTitle(part).name);
  const artist = (part: string) => {
    const own = plain(part);
    return own.length > 1 && artists.some((name) => own.includes(name) || name.includes(own));
  };
  return [...text.matchAll(/\s*[-–—]\s*/g)].some(({ 0: dash, index }) => {
    const [left, right] = [text.slice(0, index), text.slice(index + dash.length)];
    if (!left || !right) return false;
    return title(left) ? /^\s.*\s$/.test(dash) || artist(right) : title(right) && artist(left);
  });
}

/**
 * 名单占哪些行，连同紧挨着的空行。只看首尾各连着的一段；夹在名单中间的，带着名目、只写曲名
 * 或写着作品名的行也算
 */
function creditRows(rows: readonly string[], names: CreditNames): ReadonlySet<number> {
  const titles = new Set(names.titles.map((title) => readTitle(title).name));
  const artists = names.artists.map(plain).filter(Boolean);
  const found = new Set<number>();
  const scan = (order: readonly number[]) => {
    let misses = 0;
    let inside = false;
    let between: number[] = [];
    for (const index of order) {
      const text = rows[index] ?? '';
      const label = LABEL.exec(text)?.[1];
      if (
        NOTICE.test(text) ||
        (label !== undefined && ROLE.test(simplifyChars(label.normalize('NFKC')))) ||
        (index < 2 && isHeading(text, titles, artists))
      ) {
        for (const row of [...between, index]) found.add(row);
        between = [];
        misses = 0;
        inside = true;
      } else if (!text) {
        if (inside) found.add(index);
        else between.push(index);
      } else {
        inside = false;
        if (++misses > MISSES) return;
        if (label !== undefined || /《.+》/.test(text) || titles.has(readTitle(text).name))
          between.push(index);
      }
    }
  };
  const order = rows.map((_, index) => index);
  scan(order);
  scan([...order].reverse());
  return found;
}

/** 去掉开头与结尾的制作名单。没有名单、或去掉后一行字都不剩时原样返回 */
export function withoutCredits(content: LyricsContent, names: CreditNames): LyricsContent {
  const rows = content.kind === 'synced' ? content.lines.map(lineText) : content.lines;
  const credits = creditRows(rows, names);
  if (credits.size === 0 || rows.every((text, index) => !text || credits.has(index)))
    return content;
  return content.kind === 'synced'
    ? { kind: 'synced', lines: content.lines.filter((_, index) => !credits.has(index)) }
    : { kind: 'plain', lines: content.lines.filter((_, index) => !credits.has(index)) };
}
