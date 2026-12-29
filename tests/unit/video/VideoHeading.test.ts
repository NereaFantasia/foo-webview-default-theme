import type { MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { describe, expect, it } from 'vitest';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import type { SubtitleSource } from '../../../src/video/subtitles/subtitles.ts';
import { videoBadges } from '../../../src/video/VideoHeading.tsx';
import type { VideoStatus } from '../../../src/video/videoService.ts';

const t = createTranslate(zhCN, {});

const VIDEO: MediaContainerTrack = {
  id: '1',
  type: 'video',
  codec: 'avc1',
  width: 3840,
  height: 2160,
  frameRate: 59.94,
  colorTransfer: 16,
};

const SUBTITLE: SubtitleSource = {
  path: 'C:/v/a.srt',
  name: 'a.srt',
  format: 'srt',
  language: null,
  origin: 'file',
};

const texts = (
  track: MediaContainerTrack | null,
  status: VideoStatus = 'ready',
  sources: readonly SubtitleSource[] = [],
) => videoBadges({ status, track }, { sources }, t).map((badge) => badge.text);

describe('页头角标', () => {
  it('按当前这路画面标 4K、HDR、高帧率，有字幕时标 CC', () => {
    expect(texts(VIDEO, 'ready', [SUBTITLE])).toEqual(['4K', 'HDR', '60 帧', 'CC']);
  });

  it('短边不到 2160、传输特性不是 PQ 或 HLG、帧率低于 50 时不标；竖屏按短边算', () => {
    expect(texts({ ...VIDEO, width: 2560, height: 1440, colorTransfer: 1, frameRate: 30 })).toEqual(
      [],
    );
    expect(
      texts({ ...VIDEO, width: 2160, height: 3840, colorTransfer: 18, frameRate: 50 }),
    ).toEqual(['4K', 'HDR', '50 帧']);
  });

  it('画面没就绪或没有视频轨时没有角标', () => {
    expect(texts(VIDEO, 'loading', [SUBTITLE])).toEqual([]);
    expect(texts(null, 'ready', [SUBTITLE])).toEqual([]);
  });
});
