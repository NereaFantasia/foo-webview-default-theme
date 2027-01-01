import { expect, test } from 'vitest';
import { emptyTrackInfo } from '../../../../src/track/info/trackInfoModel.ts';
import {
  infoBytes,
  infoDuration,
  copyInfoFields,
  trackInfoRows,
} from '../../../../src/track/info/trackInfoRows.ts';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { en } from '../../../../src/i18n/en.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const t = createTranslate(en, {});

test('时长和文件大小单位明确，零字节有效，未知值不冒充零', () => {
  expect(infoDuration(3661)).toBe('1:01:01');
  expect(infoDuration(0)).toBeUndefined();
  expect(infoBytes(1024, 'en')).toBe('1 KiB');
  expect(infoBytes(0, 'en')).toBe('0 B');
  expect(infoBytes(-1, 'en')).toBeUndefined();
});

test('无标签时元数据不引用标题或曲序的显示回退，空值不等于没标签', () => {
  const state = {
    ...emptyTrackInfo(makeTrack({ title: '猜测标题', trackNumber: 7 })),
    metadata: {
      status: 'ready' as const,
      value: {
        success: true as const,
        path: '',
        tags: { ARTIST: ['', 'A, B'] },
        info: { duration: 0, bitrate: 0, sampleRate: 0, channels: 0, codec: '' },
      },
    },
  };
  const rows = trackInfoRows(state, 'metadata', t, 'en');
  expect(rows.find((row) => row.label === 'trackInfo.trackTitle')?.values).toEqual([]);
  expect(rows.find((row) => row.label === 'trackInfo.trackNumber')?.values).toEqual([]);
  expect(rows.find((row) => row.label === 'trackInfo.artist')?.values).toEqual(['', 'A, B']);
  expect(JSON.parse(copyInfoFields(state, t, 'en'))).toMatchObject({
    Metadata: { Title: 'Not tagged', Artist: ['', 'A, B'] },
    'All tags': { ARTIST: ['', 'A, B'] },
  });
});

test('无损位深未知和有损不适用分开，源文件大小不当作分轨大小', () => {
  const state = {
    ...emptyTrackInfo(makeTrack({ subsong: 3 })),
    audio: { status: 'ready' as const, value: { encoding: 'lossy' } },
  };
  const rows = trackInfoRows(state, 'audio', t, 'en');
  expect(rows.find((row) => row.label === 'trackInfo.bitDepth')?.missing).toBe(
    'trackInfo.notApplicable',
  );
  expect(
    trackInfoRows(state, 'file', t, 'en').some((row) => row.label === 'trackInfo.sourceSize'),
  ).toBe(true);
});

test('在线曲目的来源写平台、请求的音质与曲目 ID，走了补全时多一行音源；本地曲目没有这一节', () => {
  const path = 'http://127.0.0.1:51234/music/stream/wy/186016.flac?q=flac';
  const state = emptyTrackInfo(makeTrack({ path }));
  const source = {
    ref: { platform: 'wy', id: '186016' },
    quality: 'flac',
    unblocked: false,
  } as const;
  const values = (unblocked: boolean) =>
    trackInfoRows(state, 'source', t, 'en', { ...source, unblocked }).map((row) => [
      row.label,
      row.values,
    ]);
  expect(values(false)).toEqual([
    ['trackInfo.platform', ['NetEase Cloud Music']],
    ['trackInfo.requestedQuality', ['Lossless']],
    ['trackInfo.trackId', ['186016']],
  ]);
  expect(values(true)).toContainEqual(['trackInfo.audioSource', ['Third-party source']]);
  expect(trackInfoRows(state, 'source', t, 'en')).toEqual([]);
  expect(JSON.parse(copyInfoFields(state, t, 'en', { ...source, unblocked: true }))).toMatchObject({
    Source: { Platform: 'NetEase Cloud Music', 'Audio source': 'Third-party source' },
  });
});

test('视频节：常见编码 ID 换成名字，分辨率、帧率、比特率带单位，动态范围按传输特性分 PQ、HLG 与 SDR', () => {
  const video = (extra: object) => ({
    ...emptyTrackInfo(makeTrack({ path: 'E:/movie.mkv' })),
    video: {
      status: 'ready' as const,
      value: { id: '1', type: 'video' as const, codec: 'V_MPEGH/ISO/HEVC', ...extra },
    },
  });
  const values = (state: ReturnType<typeof video>) =>
    Object.fromEntries(
      trackInfoRows(state, 'video', t, 'en').map(({ label, values }) => [label, values[0]]),
    );
  expect(
    values(
      video({
        width: 3840,
        height: 2160,
        frameRate: 23.976,
        bitrate: 15_400_000,
        colorTransfer: 16,
      }),
    ),
  ).toEqual({
    'trackInfo.codec': 'H.265',
    'trackInfo.resolution': '3840 × 2160',
    'trackInfo.frameRate': '23.976 fps',
    'trackInfo.bitrate': '15400 kbps',
    'trackInfo.dynamicRange': 'HDR (PQ)',
  });
  expect(values(video({ codec: 'xyz1', colorTransfer: 18 }))).toMatchObject({
    'trackInfo.codec': 'xyz1',
    'trackInfo.dynamicRange': 'HDR (HLG)',
    'trackInfo.resolution': undefined,
  });
  expect(values(video({ colorTransfer: 1 }))['trackInfo.dynamicRange']).toBe('SDR');
  // 容器没写传输特性、或写的是「未指定」时不猜 SDR：HDR 可能只标在码流里
  expect(values(video({}))['trackInfo.dynamicRange']).toBeUndefined();
  expect(values(video({ colorTransfer: 2 }))['trackInfo.dynamicRange']).toBeUndefined();
});

test('视频节补上显示比例、位深、色域与容器里的各条轨、章节数和附带字体；给不出的这几项不列，在线视频列出所在的档', () => {
  const state = (value: object) => ({
    ...emptyTrackInfo(makeTrack({ path: 'E:/movie.mkv' })),
    video: {
      status: 'ready' as const,
      value: { id: '1', type: 'video' as const, codec: 'V_MPEG4/ISO/AVC', ...value },
    },
  });
  const rows = (value: object) =>
    Object.fromEntries(
      trackInfoRows(state(value), 'video', t, 'en').map(({ label, values }) => [label, values]),
    );
  const container = {
    success: true as const,
    recognized: true,
    container: 'matroska' as const,
    tracks: [
      { id: '1', type: 'video' as const, codec: 'V_MPEG4/ISO/AVC' },
      { id: '2', type: 'audio' as const, codec: 'A_AAC', language: 'ja', default: true },
      { id: '3', type: 'audio' as const, codec: 'A_FLAC', language: 'und' },
      { id: '4', type: 'subtitle' as const, codec: 'S_TEXT/ASS', language: 'zh', forced: true },
    ],
    attachments: [
      { id: '9', name: 'SourceHanSans.otf' },
      { id: '10', name: 'cover.jpg', mimeType: 'image/jpeg' },
    ],
    chapters: [
      { start: 0, end: 10, title: 'A' },
      { start: 10, end: 20, title: 'B' },
    ],
  };
  expect(
    rows({ displayAspectRatio: 1.7778, bitDepth: 10, colorPrimaries: 9, container }),
  ).toMatchObject({
    'trackInfo.displayAspect': ['16:9'],
    'trackInfo.bitDepth': ['10 bit'],
    'trackInfo.colorPrimaries': ['BT.2020'],
    'trackInfo.container': ['Matroska'],
    'trackInfo.audioTracks': ['Japanese\u2003AAC\u2003Default', 'FLAC'],
    'trackInfo.subtitleTracks': ['Chinese\u2003ASS\u2003Forced'],
    'trackInfo.chapters': ['2'],
    'trackInfo.fonts': ['SourceHanSans.otf'],
  });
  const bare = rows({ displayAspectRatio: 2.39 });
  expect(bare['trackInfo.displayAspect']).toEqual(['2.39:1']);
  for (const label of ['trackInfo.rotation', 'trackInfo.bitDepth', 'trackInfo.container'])
    expect(bare).not.toHaveProperty(label);
  expect(rows({ tier: '1080P 高清' })['trackInfo.videoTier']).toEqual(['1080P 高清']);
});
