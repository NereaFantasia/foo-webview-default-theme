import { encryptQrcHex } from '@applemusic-like-lyrics/lyric';
import { describe, expect, it } from 'vitest';
import { rankCandidates } from '../../../../src/lyrics/online/lyricsMatch.ts';
import type { LyricsCandidate, LyricsQuery } from '../../../../src/lyrics/online/lyricsSource.ts';
import { createQqSource } from '../../../../src/lyrics/online/qq.ts';
import { installLyricsHttp, json, type LyricsRoutes } from '../../../fixtures/lyricsHttp.ts';

const GATEWAY = 'https://u.y.qq.com/cgi-bin/musicu.fcg';

const query: LyricsQuery = {
  title: 'アイドル',
  artists: ['YOASOBI', 'Ayase'],
  album: 'アイドル',
  albumArtists: [],
  durationMs: 213_233,
};

const candidate: LyricsCandidate = {
  source: 'qq',
  ref: '001MFU8s2twj4U',
  title: 'アイドル (偶像)',
  artists: ['YOASOBI'],
  album: 'アイドル',
  durationMs: 213_000,
};

const reply = (data: unknown, code = 0) => json({ code: 0, request: { code, data } });
const songs = (...items: unknown[]) => reply({ code: 0, body: { item_song: items }, meta: {} });

/** QRC 逐字词包在 XML 的属性里 */
const qrc = (body: string) =>
  encryptQrcHex(
    `<?xml version="1.0" encoding="utf-8"?>\n<QrcInfos>\n<LyricInfo LyricCount="1">\n<Lyric_1 LyricType="1" LyricContent="[ti:アイドル (偶像)]\n${body}"/>\n</LyricInfo>\n</QrcInfos>`,
  );

function sent(http: ReturnType<typeof installLyricsHttp>): unknown {
  return JSON.parse(http.requests()[0]?.url.searchParams.get('data') ?? '{}').request;
}

describe('QQ 音乐来源', () => {
  it('按曲名加第一位艺人搜；译名与副标题记作别名，时长由整秒换成毫秒，命中标记去掉', async () => {
    const http = installLyricsHttp({
      [GATEWAY]: songs(
        {
          mid: '001MFU8s2twj4U',
          name: 'アイドル',
          title: 'アイドル (偶像)',
          subtitle: '《我推的孩子》片头曲|第1话片尾曲',
          singer: [{ name: 'YOASOBI', title: '<em>YOASOBI</em>' }],
          album: { mid: '002abc', name: 'アイドル' },
          interval: 213,
        },
        { mid: '', name: '缺 mid 的不要' },
      ),
    });
    expect(await createQqSource(http.host).search(query)).toEqual([
      {
        ...candidate,
        aliases: ['偶像', '《我推的孩子》片头曲', '第1话片尾曲'],
        coverUrl: 'https://y.gtimg.cn/music/photo_new/T002R150x150M000002abc.jpg',
      },
    ]);
    expect(sent(http)).toMatchObject({ param: { query: 'アイドル YOASOBI' } });
  });

  it('标题括号里是版本说明时不当别名', async () => {
    const live = { mid: 'a', name: '晴天', title: '晴天 (Live)', singer: [], interval: 249 };
    const http = installLyricsHttp({ [GATEWAY]: songs(live) });
    const [found] = (await createQqSource(http.host).search(query)) as LyricsCandidate[];
    expect(found).toMatchObject({ title: '晴天 (Live)' });
    expect(found).not.toHaveProperty('aliases');
  });

  it('QQ 音乐在线曲目按 ID 认出唯一候选，不发搜索请求；手动搜索照旧按关键词搜', async () => {
    const http = installLyricsHttp({ [GATEWAY]: songs() });
    const source = createQqSource(http.host);
    const online = { ...query, qqId: '001MFU8s2twj4U' };
    const found = await source.search(online);
    expect(http.requests()).toEqual([]);
    const ranked = found === 'failed' ? [] : rankCandidates(online, found, 'high');
    expect(ranked).toMatchObject([
      { candidate: { ref: '001MFU8s2twj4U' }, match: { level: 'perfect' } },
    ]);
    expect(await source.search({ ...online, keywords: 'Idol' })).toEqual([]);
    expect(sent(http)).toMatchObject({ param: { query: 'Idol' } });
  });

  it('网关答错误码或连不上时搜索与取词都答失败', async () => {
    const refused: LyricsRoutes = { [GATEWAY]: reply({}, 2001) };
    for (const routes of [refused, {}]) {
      const source = createQqSource(installLyricsHttp(routes).host);
      expect(await source.search(query)).toBe('failed');
      expect(await source.fetch(candidate)).toBe('failed');
    }
  });

  it('逐字词配上译文与音译；去掉「曲名 - 歌手」的首行与译文的来源说明', async () => {
    const http = installLyricsHttp({
      [GATEWAY]: reply({
        lyric: qrc(
          '[0,400]アイドル(0,200) - (200,100)YOASOBI(300,100)\n[1000,2000]無敵(1000,500)の笑顔で(1500,1500)\n[4000,1000]荒ら(4000,500)す(4500,500)',
        ),
        trans: encryptQrcHex(
          '[00:00.00]以下歌词翻译由文曲大模型提供\n[00:01.00]用无敌的笑容\n[00:04.00]//',
        ),
        roma: qrc('[1000,2000]mu te ki (1000,500)no (1500,1500)'),
      }),
    });
    const content = await createQqSource(http.host).fetch(candidate);
    expect(content).toMatchObject({
      kind: 'synced',
      lines: [
        {
          startTime: 1000,
          words: [{ word: '無敵' }, { word: 'の笑顔で' }],
          translatedLyric: '用无敌的笑容',
          romanLyric: 'mu te ki no',
        },
        { startTime: 4000, translatedLyric: '' },
      ],
    });
    expect(sent(http)).toMatchObject({ param: { songMID: '001MFU8s2twj4U' } });
  });

  it('没有逐字词时正文是逐行 LRC；没有时间轴的按纯文本给', async () => {
    const line = installLyricsHttp({
      [GATEWAY]: reply({ lyric: encryptQrcHex('[00:01.00]一行\n[00:03.00]二行') }),
    });
    expect(await createQqSource(line.host).fetch(candidate)).toMatchObject({
      kind: 'synced',
      lines: [{ startTime: 1000 }, { startTime: 3000 }],
    });
    const plain = installLyricsHttp({ [GATEWAY]: reply({ lyric: encryptQrcHex('一行\n二行') }) });
    expect(await createQqSource(plain.host).fetch(candidate)).toEqual({
      kind: 'plain',
      lines: ['一行', '二行'],
    });
  });

  it('没有歌词、纯音乐与不提供歌词的说明答没有；解不开的正文答失败', async () => {
    const answer = (lyric: string) =>
      createQqSource(installLyricsHttp({ [GATEWAY]: reply({ lyric }) }).host).fetch(candidate);
    expect(await answer('')).toBe('missing');
    expect(await answer(encryptQrcHex('[00:00:00]此歌曲为没有填词的纯音乐，请您欣赏'))).toBe(
      'missing',
    );
    expect(await answer(encryptQrcHex('未经许可,不得翻唱或使用'))).toBe('missing');
    expect(await answer('不是十六进制')).toBe('failed');
  });
});
