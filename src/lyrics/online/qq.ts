import type { LyricLine } from '@applemusic-like-lyrics/core';
import { decryptQrcHex, parseQrc } from '@applemusic-like-lyrics/lyric';
import { readTitle } from '../../track/sameRecording.ts';
import {
  attachLineTexts,
  parseLyricsText,
  syncedContent,
  type LyricsContent,
} from '../lyricsText.ts';
import {
  asList,
  asNumber,
  asText,
  field,
  lyricsGet,
  lyricsJson,
  type LyricsHttpHost,
} from './lyricsHttp.ts';
import {
  knownCandidate,
  type LyricsCandidate,
  type LyricsQuery,
  type LyricsSource,
} from './lyricsSource.ts';

const GATEWAY_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
/** 未登录的精简版客户端：不登录时只有它搜得到歌曲 */
const CLIENT = {
  ct: 11,
  cv: '1003006',
  v: '1003006',
  tmeAppID: 'qqmusiclight',
  nettype: 'NETWORK_WIFI',
  udid: '0',
  uid: '0',
};
const HEADERS = { Cookie: 'tmeLoginType=-1' };
const SEARCH_LIMIT = 10;
/** 搜索接口最多收这么多个字 */
const KEYWORD_LIMIT = 60;

/** 网关对没有填词与不提供歌词的曲目，在歌词正文里写的说明 */
const NO_LYRICS = /没有填词的纯音乐|未经许可,?，?不得翻唱/;
/** 译文里混着的来源与版权说明 */
const TRANSLATION_NOTICE = /歌词翻译由.*提供|享有本翻译作品的著作权/;

/** 请求放在网址里：宿主的 `http.request` 只发 GET。失败答 null */
async function ask(
  host: LyricsHttpHost,
  module: string,
  method: string,
  param: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<unknown> {
  const params = new URLSearchParams({
    format: 'json',
    data: JSON.stringify({ comm: CLIENT, request: { module, method, param } }),
  });
  const answer = await lyricsGet(host, `${GATEWAY_URL}?${params.toString()}`, HEADERS, signal);
  const reply = field(lyricsJson(answer), 'request');
  if (answer?.status !== 200 || field(reply, 'code') !== 0) return null;
  return field(reply, 'data') ?? null;
}

/** 搜索结果用 `<em>` 标出命中的字 */
const plain = (value: unknown) =>
  asText(value)
    .replace(/<\/?em>/g, '')
    .trim();

/**
 * `title` 在 `name` 后面用括号附上译名或版本说明，如「アイドル (偶像)」与「晴天 (Live)」，译名另当别名；
 * `subtitle` 是「|」隔开的别名与出处。歌手的 `title` 同样附着外文名。时长是整秒
 */
function candidateOf(item: unknown): LyricsCandidate | null {
  const ref = asText(field(item, 'mid'));
  const name = plain(field(item, 'name'));
  const title = plain(field(item, 'title')) || name;
  if (!ref || !title) return null;
  const note = title.startsWith(name) ? /^\s*\(([^()]+)\)/.exec(title.slice(name.length))?.[1] : '';
  const aliases = [
    readTitle(title).versions ? '' : (note ?? ''),
    ...plain(field(item, 'subtitle')).split('|'),
  ].filter(Boolean);
  const album = field(item, 'album');
  const cover = asText(field(album, 'mid'));
  return {
    source: 'qq',
    ref,
    title,
    ...(aliases.length ? { aliases } : {}),
    artists: asList(field(item, 'singer'))
      .map((singer) => plain(field(singer, 'title')) || plain(field(singer, 'name')))
      .filter(Boolean),
    album: plain(field(album, 'name')),
    durationMs: asNumber(field(item, 'interval')) * 1000,
    ...(cover
      ? { coverUrl: `https://y.gtimg.cn/music/photo_new/T002R150x150M000${cover}.jpg` }
      : {}),
  };
}

/** 三份正文都是加密的十六进制串；没有或解不开时答空串 */
function decrypted(value: unknown): string {
  const hex = asText(value);
  if (!hex) return '';
  try {
    return decryptQrcHex(hex);
  } catch {
    return '';
  }
}

/** 有逐字词时正文是 XML，QRC 在属性里；没有逐字词时是 LRC，答 null */
function qrcLines(text: string): LyricLine[] | null {
  const body = /LyricContent="([\s\S]*)"\s*\/>/.exec(text)?.[1];
  if (body === undefined) return null;
  try {
    return parseQrc(body);
  } catch {
    return [];
  }
}

const textOf = (line: LyricLine) => line.words.map((word) => word.word).join('');

/** 去掉写着「曲名 - 歌手」的首行 */
function withoutHeading(content: LyricsContent, title: string): LyricsContent {
  const [first, ...rest] = content.kind === 'synced' ? content.lines : [];
  if (!first || rest.length === 0) return content;
  const heading = textOf(first);
  const { name } = readTitle(title);
  return heading.includes(' - ') &&
    heading.split(' - ').some((part) => readTitle(part).name === name)
    ? { kind: 'synced', lines: rest }
    : content;
}

/** QQ 音乐：匿名的客户端网关。有 QRC 逐字词时用它，配上译文与音译；没有时是逐行 LRC */
export function createQqSource(host: LyricsHttpHost): LyricsSource {
  return {
    id: 'qq',
    byKeywords: true,
    async search(query: LyricsQuery, signal?: AbortSignal) {
      // QQ 音乐在线曲目：这一首就是唯一的候选，取词只用 ID
      if (query.qqId && !query.keywords) return [knownCandidate('qq', query.qqId, query)];
      const data = await ask(
        host,
        'music.search.SearchCgiService',
        'DoSearchForQQMusicLite',
        {
          search_id: String(Date.now()),
          remoteplace: 'search.android.keyboard',
          query: (
            query.keywords ?? [query.title, query.artists[0]].filter(Boolean).join(' ')
          ).slice(0, KEYWORD_LIMIT),
          // 不登录搜歌曲要送 7，送 0 时答错误
          search_type: 7,
          num_per_page: SEARCH_LIMIT,
          page_num: 1,
          highlight: 0,
          nqc_flag: 0,
          page_id: 1,
          grp: 1,
        },
        signal,
      );
      const body = field(data, 'body');
      if (!body) return 'failed';
      return asList(field(body, 'item_song')).flatMap((item) => candidateOf(item) ?? []);
    },
    async fetch(candidate: LyricsCandidate, signal?: AbortSignal) {
      const data = await ask(
        host,
        'music.musichallSong.PlayLyricInfo',
        'GetPlayLyricInfo',
        { songMID: candidate.ref, crypt: 1, ct: 19, cv: 2111, qrc: 1, trans: 1, roma: 1, type: 0 },
        signal,
      );
      if (!data) return 'failed';
      if (!asText(field(data, 'lyric'))) return 'missing';
      const text = decrypted(field(data, 'lyric'));
      if (!text) return 'failed';
      if (NO_LYRICS.test(text)) return 'missing';
      const words = qrcLines(text);
      const content = words ? syncedContent(words) : parseLyricsText(text);
      if (!content) return 'missing';
      const trimmed = withoutHeading(content, candidate.title);
      if (trimmed.kind === 'plain') return trimmed;
      const translation = decrypted(field(data, 'trans'))
        .split('\n')
        .filter((line) => !TRANSLATION_NOTICE.test(line))
        .join('\n');
      const roman = qrcLines(decrypted(field(data, 'roma'))) ?? [];
      return {
        kind: 'synced',
        lines: attachLineTexts(
          attachLineTexts(trimmed.lines, translation, 'translatedLyric'),
          roman,
          'romanLyric',
        ),
      };
    },
  };
}
