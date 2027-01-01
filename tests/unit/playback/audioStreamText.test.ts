import { describe, expect, it } from 'vitest';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import type { AudioStream } from '../../../src/playback/audioStreams.ts';
import { audioStreamText } from '../../../src/playback/AudioStreamMenu.tsx';

const t = createTranslate(zhCN, {});

function text(extra: Partial<AudioStream>) {
  return audioStreamText(
    { index: 1, default: false, selected: false, info: {}, ...extra },
    t,
    'zh-CN',
  );
}

describe('音频流菜单的文字', () => {
  it('主行按界面语言写语言名，Matroska 的 ISO 639-2 代码也认得', () => {
    expect(text({ language: 'jpn' }).name).toBe('日语');
    expect(text({ language: 'ger' }).name).toBe('德语');
  });

  it('没有语言、语言未定或认不出时写「音频流 n」，n 从 1 起', () => {
    expect(text({}).name).toBe('音频流 2');
    expect(text({ language: 'und' }).name).toBe('音频流 2');
    expect(text({ language: 'xyz' }).name).toBe('音频流 2');
  });

  it('副行写编码、声道、采样率、码率，默认流末尾加「默认」，缺的项不写', () => {
    expect(
      text({ codec: 'FLAC', channels: 2, sampleRate: 44100, bitrate: 1411, default: true }).detail,
    ).toBe('FLAC\u2003立体声\u200344.1 kHz\u20031411 kbps\u2003默认');
    expect(text({ codec: 'AAC', channels: 1, sampleRate: 48000 }).detail).toBe(
      'AAC\u2003单声道\u200348 kHz',
    );
    expect(text({ channels: 6 }).detail).toBe('6 声道');
    expect(text({}).detail).toBe('');
  });
});
