import { describe, expect, it } from 'vitest';
import {
  decodeSubtitle,
  languageScore,
  parseSubtitles,
  subtitleFormatOf,
  subtitleLanguage,
} from '../../../../src/video/subtitles/subtitleParse.ts';

describe('字幕解析', () => {
  it('SRT：逗号毫秒、多行正文；保留斜体粗体，去掉 font 标签与定位码，时间不合法的条目丢掉', () => {
    const text = [
      '1',
      '00:00:01,500 --> 00:00:03,000',
      '{\\an8}<font color="#fff">第一行</font>',
      '<i>第二行</i>',
      '',
      '2',
      '00:01:00,000 --> 00:00:59,000',
      '倒着的时间',
      '',
      '3',
      '01:00:00,000 --> 01:00:02,250',
      'Last',
    ].join('\r\n');
    expect(parseSubtitles(text, 'srt')).toEqual([
      { start: 1.5, end: 3, text: '第一行\n<i>第二行</i>' },
      { start: 3600, end: 3602.25, text: 'Last' },
    ]);
  });

  it('WebVTT：跳过文件头、NOTE 与 cue 标识，时间行后的位置设置不影响解析，分钟形式的短时间也认', () => {
    const text = [
      'WEBVTT',
      '',
      'NOTE 这一段是注释',
      '',
      'intro',
      '00:05.000 --> 00:07.500 line:0 align:start',
      '<v Narrator>Hello</v> <b>world</b>',
    ].join('\n');
    expect(parseSubtitles(text, 'vtt')).toEqual([
      { start: 5, end: 7.5, text: 'Hello <b>world</b>' },
    ]);
  });

  it('ASS：按 Format 找列，正文里的逗号保留；覆盖码去掉、\\N 换行、尖括号转义，绘图行与其他节的行不算', () => {
    const text = [
      '[Script Info]',
      'Title: x',
      '[V4+ Styles]',
      'Format: Name, Fontname',
      'Style: Default,Arial',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\i1}你好，{\\i0}世界\\N第二行, 带逗号',
      'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100',
      'Comment: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,注释行',
      'Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,a<b',
    ].join('\n');
    expect(parseSubtitles(text, 'ass')).toEqual([
      { start: 1, end: 2.5, text: '你好，世界\n第二行, 带逗号' },
      { start: 7, end: 8, text: 'a&lt;b' },
    ]);
  });

  it('扩展名认格式：SSA 按 ASS 读，其他扩展名不算字幕', () => {
    expect(subtitleFormatOf('片名.zh.SRT')).toBe('srt');
    expect(subtitleFormatOf('a.ssa')).toBe('ass');
    expect(subtitleFormatOf('a.sub')).toBeNull();
  });
});

describe('字幕编码', () => {
  it('带 BOM 的 UTF-8 与 UTF-16 按 BOM 读，去掉 BOM', () => {
    expect(decodeSubtitle(new Uint8Array([0xef, 0xbb, 0xbf, 0xe4, 0xb8, 0xad]))).toBe('中');
    expect(decodeSubtitle(new Uint8Array([0xff, 0xfe, 0x2d, 0x4e]))).toBe('中');
  });

  it('不是合法 UTF-8 时按 GB18030 读', () => {
    expect(decodeSubtitle(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]))).toBe('中文');
  });
});

describe('字幕语言', () => {
  it('从视频主名之后的段落认语言：标准标签、三字母代码与 chs、繁体这类写法；sdh、forced 不算', () => {
    expect(subtitleLanguage('Movie.zh-CN.srt', 'Movie')).toBe('zh-CN');
    expect(subtitleLanguage('movie.chs.ass', 'Movie')).toBe('zh-Hans');
    expect(subtitleLanguage('Movie.繁体.ass', 'Movie')).toBe('zh-Hant');
    expect(languageScore(subtitleLanguage('Movie.eng.forced.srt', 'Movie'), 'en')).toBe(2);
    expect(subtitleLanguage('Movie.sdh.srt', 'Movie')).toBeNull();
    expect(subtitleLanguage('Movie.srt', 'Movie')).toBeNull();
  });

  it('手动加载的文件名不以视频主名开头时，跳过第一段再认', () => {
    expect(subtitleLanguage('Other.ja.srt', 'Movie')).toBe('ja');
  });

  it('与界面语言的接近程度：语言与书写系统都同最高，只有语言同其次', () => {
    expect(languageScore('zh-Hans', 'zh-CN')).toBe(2);
    expect(languageScore('zh-Hant', 'zh-CN')).toBe(1);
    expect(languageScore('en', 'zh-CN')).toBe(0);
    expect(languageScore(null, 'zh-CN')).toBe(0);
  });
});
