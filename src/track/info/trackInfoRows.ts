import type { MessageKey } from '../../i18n/en.ts';
import type { Translate } from '../../i18n/translate.ts';
import { languageName } from '../../playback/AudioStreamMenu.tsx';
import { qualityLabel } from '../../playback/musicPlatforms.ts';
import type { OnlineSource } from '../../playback/onlineTracks.ts';
import { trackCodecName, videoCodecName } from '../mediaKind.ts';
import {
  findInfoTag,
  infoTags,
  infoSections,
  type InfoSection,
  type InfoContainer,
  type InfoTag,
  type InfoVideo,
  type TrackInfoState,
} from './trackInfoModel.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

export interface InfoRow {
  readonly label: MessageKey;
  readonly values: readonly string[];
  readonly missing?: MessageKey;
}

type TagField = readonly [MessageKey, ...string[]];
const METADATA: readonly TagField[] = [
  ['trackInfo.trackTitle', 'TITLE'],
  ['trackInfo.artist', 'ARTIST'],
  ['trackInfo.albumArtist', 'ALBUM ARTIST', 'ALBUMARTIST'],
  ['trackInfo.album', 'ALBUM'],
  ['trackInfo.date', 'DATE'],
  ['trackInfo.genre', 'GENRE'],
  ['trackInfo.trackNumber', 'TRACKNUMBER'],
  ['trackInfo.totalTracks', 'TOTALTRACKS', 'TRACKTOTAL'],
  ['trackInfo.discNumber', 'DISCNUMBER'],
  ['trackInfo.totalDiscs', 'TOTALDISCS', 'DISCTOTAL'],
];
const CREDITS: readonly TagField[] = [
  ['trackInfo.composer', 'COMPOSER'],
  ['trackInfo.lyricist', 'LYRICIST', 'LYRICS BY'],
  ['trackInfo.performer', 'PERFORMER'],
  ['trackInfo.conductor', 'CONDUCTOR'],
  ['trackInfo.work', 'WORK'],
  ['trackInfo.movement', 'MOVEMENT', 'MOVEMENTNAME'],
  ['trackInfo.label', 'LABEL', 'PUBLISHER'],
  ['trackInfo.catalog', 'CATALOGNUMBER', 'CATALOG'],
  ['trackInfo.originalDate', 'ORIGINALDATE', 'ORIGINAL RELEASE DATE'],
  ['trackInfo.bpm', 'BPM'],
  ['trackInfo.comment', 'COMMENT', 'DESCRIPTION'],
];

function taggedRows(tags: readonly InfoTag[], fields: readonly TagField[]): InfoRow[] {
  return fields.map(([label, ...names]) => ({
    label,
    values: findInfoTag(tags, names),
    missing: 'trackInfo.notTagged',
  }));
}

function row(label: MessageKey, value: string | undefined): InfoRow {
  return { label, values: value === undefined || value === '' ? [] : [value] };
}

function positive(value: number | undefined, suffix = ''): string | undefined {
  return value !== undefined && value > 0 ? `${value}${suffix}` : undefined;
}

export function infoDuration(seconds: number | undefined): string | undefined {
  if (!seconds || seconds < 0) return undefined;
  const value = Math.floor(seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value / 60) % 60;
  return `${hours ? `${hours}:${String(minutes).padStart(2, '0')}` : minutes}:${String(value % 60).padStart(2, '0')}`;
}

/**
 * H.273 的传输特性编号：16 是 PQ（HDR10 等），18 是 HLG，其余按 SDR。宿主只读容器里的色彩字段，
 * 不读 H.264 / HEVC 码流里的标注。容器没写、或写的是 2（未指定）时不下结论：HDR 文件可能只在码流里标注
 */
function dynamicRange(video: InfoVideo): MessageKey | undefined {
  if (video.colorTransfer === undefined || video.colorTransfer === 2) return undefined;
  if (video.colorTransfer === 16) return 'trackInfo.hdrPq';
  return video.colorTransfer === 18 ? 'trackInfo.hdrHlg' : 'trackInfo.sdr';
}

const CONTAINERS: Readonly<Record<NonNullable<InfoContainer['container']>, string>> = {
  mp4: 'MP4',
  mov: 'QuickTime',
  matroska: 'Matroska',
  webm: 'WebM',
};

/** H.273 的色彩原色编号 */
const PRIMARIES: Readonly<Record<number, string>> = {
  1: 'BT.709',
  5: 'BT.601',
  6: 'BT.601',
  9: 'BT.2020',
  11: 'DCI-P3',
  12: 'Display P3',
};

/** 显示比例与常见比例相差 1% 以内时写成常见的说法 */
const RATIOS: readonly (readonly [number, string])[] = [
  [16 / 9, '16:9'],
  [4 / 3, '4:3'],
  [21 / 9, '21:9'],
  [1, '1:1'],
  [9 / 16, '9:16'],
  [3 / 4, '3:4'],
];

function ratioText(value: number | undefined): string | undefined {
  if (!value || value <= 0) return undefined;
  const known = RATIOS.find(([ratio]) => Math.abs(ratio - value) / ratio < 0.01);
  return known?.[1] ?? `${value.toFixed(2)}:1`;
}

const FONT_FILE = /\.(?:ttf|otf|ttc|woff2?)$/i;

/** 音轨与字幕轨各一行：语言、编码与默认、强制标记 */
function streamText(track: InfoContainer['tracks'][number], t: Translate, locale: string): string {
  return [
    languageName(track.language, locale),
    trackCodecName(track.codec),
    track.default ? t('trackInfo.defaultTrack') : undefined,
    track.forced ? t('trackInfo.forcedTrack') : undefined,
  ]
    .filter(Boolean)
    .join(FACT_GAP);
}

/** 整个容器的几项；没有内容的项不列 */
function containerRows(container: InfoContainer, t: Translate, locale: string): InfoRow[] {
  const streams = (type: 'audio' | 'subtitle') =>
    container.tracks
      .filter((item) => item.type === type)
      .map((item) => streamText(item, t, locale));
  const fonts = container.attachments
    .filter((item) => item.mimeType?.includes('font') || FONT_FILE.test(item.name))
    .map((item) => item.name);
  return [
    row('trackInfo.container', container.container && CONTAINERS[container.container]),
    { label: 'trackInfo.audioTracks', values: streams('audio') },
    { label: 'trackInfo.subtitleTracks', values: streams('subtitle') },
    row(
      'trackInfo.chapters',
      container.chapters?.length ? String(container.chapters.length) : undefined,
    ),
    { label: 'trackInfo.fonts', values: fonts },
  ];
}

function videoRows(video: InfoVideo, t: Translate, locale: string): InfoRow[] {
  const range = dynamicRange(video);
  const primaries =
    video.colorPrimaries === undefined ? undefined : PRIMARIES[video.colorPrimaries];
  // 来源给不出就不列的几项，不写「未知」
  const extra = (rows: readonly InfoRow[]) => rows.filter((item) => item.values.length);
  return [
    ...extra([row('trackInfo.videoTier', video.tier)]),
    row('trackInfo.codec', videoCodecName(video.codec)),
    row(
      'trackInfo.resolution',
      video.width && video.height ? `${video.width} × ${video.height}` : undefined,
    ),
    ...extra([
      row('trackInfo.displayAspect', ratioText(video.displayAspectRatio)),
      row('trackInfo.rotation', video.rotation ? `${video.rotation}°` : undefined),
    ]),
    row(
      'trackInfo.frameRate',
      video.frameRate
        ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(video.frameRate)} fps`
        : undefined,
    ),
    row('trackInfo.bitrate', positive(Math.round((video.bitrate ?? 0) / 1000), ' kbps')),
    ...extra([
      row('trackInfo.bitDepth', positive(video.bitDepth, ' bit')),
      row('trackInfo.colorPrimaries', primaries),
    ]),
    row('trackInfo.dynamicRange', range && t(range)),
    ...extra(video.container ? containerRows(video.container, t, locale) : []),
  ];
}

export function infoBytes(bytes: number | undefined, locale: string): string | undefined {
  if (bytes === undefined || bytes < 0) return undefined;
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const index = bytes === 0 ? 0 : Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(bytes / 1024 ** index)} ${units[index]}`;
}

/** `source` 是在线曲目的来源，见 `onlineSourceOf`；本地曲目为 null */
export function trackInfoRows(
  state: TrackInfoState,
  section: InfoSection,
  t: Translate,
  locale: string,
  source: OnlineSource | null = null,
): readonly InfoRow[] {
  const { track, metadata, audio, video, file, statistics, replayGain } = state;
  if (!track) return [];
  if (section === 'source') {
    if (!source) return [];
    return [
      row('trackInfo.platform', t(`online.platform.${source.ref.platform}`)),
      row('trackInfo.requestedQuality', qualityLabel(t, source.ref.platform, source.quality)),
      ...(source.unblocked ? [row('trackInfo.audioSource', t('trackInfo.unblockedSource'))] : []),
      row('trackInfo.trackId', source.ref.id),
    ];
  }
  const tags = metadata.status === 'ready' ? infoTags(metadata.value.tags) : [];
  if (section === 'metadata') {
    return metadata.status === 'ready' ? taggedRows(tags, METADATA) : [];
  }
  if (section === 'credits')
    return taggedRows(tags, CREDITS).filter((field) => field.values.length);
  if (section === 'audio') {
    const technical = metadata.status === 'ready' ? metadata.value.info : track;
    const extras = audio.status === 'ready' ? audio.value : {};
    const encoding =
      extras.encoding === 'lossless'
        ? t('trackInfo.lossless')
        : extras.encoding === 'lossy'
          ? t('trackInfo.lossy')
          : extras.encoding;
    const bits = Number(extras.bitDepth);
    return [
      row('trackInfo.duration', infoDuration(technical.duration)),
      row('trackInfo.codec', technical.codec),
      {
        ...row('trackInfo.encoding', encoding),
        missing: audio.status === 'ready' ? 'trackInfo.unknown' : infoReadLabel(audio.status),
      },
      row('trackInfo.bitrate', positive(technical.bitrate, ' kbps')),
      row('trackInfo.sampleRate', positive(technical.sampleRate / 1000, ' kHz')),
      {
        ...row('trackInfo.bitDepth', Number.isInteger(bits) ? positive(bits, ' bit') : undefined),
        missing:
          extras.encoding === 'lossy'
            ? 'trackInfo.notApplicable'
            : audio.status === 'ready'
              ? 'trackInfo.unknown'
              : infoReadLabel(audio.status),
      },
      row('trackInfo.channels', positive(technical.channels)),
    ];
  }
  if (section === 'video') return video.status === 'ready' ? videoRows(video.value, t, locale) : [];
  if (section === 'file') {
    const value = file.status === 'ready' ? file.value : null;
    return [
      row(
        'trackInfo.fileName',
        value?.name ?? (track.absolutePath || track.path).split(/[\\/]/).pop(),
      ),
      row('trackInfo.path', track.absolutePath || track.path),
      ...(track.subsong > 0 ? [row('trackInfo.subsong', String(track.subsong))] : []),
      row(
        track.subsong > 0 ? 'trackInfo.sourceSize' : 'trackInfo.size',
        infoBytes(value?.size, locale),
      ),
      row(
        'trackInfo.modified',
        value?.modified === undefined
          ? undefined
          : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
              value.modified,
            ),
      ),
    ];
  }
  if (section === 'statistics' && statistics.status === 'ready') {
    const stats = statistics.value;
    return [
      row('trackInfo.plays', stats.playCount === undefined ? undefined : String(stats.playCount)),
      row('trackInfo.firstPlayed', stats.firstPlayed),
      row('trackInfo.lastPlayed', stats.lastPlayed),
      row('trackInfo.added', stats.added),
    ];
  }
  if (section === 'replayGain' && replayGain.status === 'ready') {
    const gain = replayGain.value;
    if (![gain.trackGain, gain.albumGain, gain.trackPeak, gain.albumPeak].some(Boolean)) return [];
    return [
      row('trackInfo.trackGain', gain.trackGain),
      row('trackInfo.albumGain', gain.albumGain),
      row('trackInfo.trackPeak', gain.trackPeak),
      row('trackInfo.albumPeak', gain.albumPeak),
    ];
  }
  return [];
}

export function infoReadLabel(status: string): MessageKey {
  switch (status) {
    case 'idle':
      return 'trackInfo.unavailable';
    case 'loading':
      return 'trackInfo.loading';
    case 'failed':
      return 'trackInfo.failed';
    case 'notApplicable':
      return 'trackInfo.notApplicable';
    default:
      return 'trackInfo.unavailable';
  }
}

export function copyInfoFields(
  state: TrackInfoState,
  t: Translate,
  locale: string,
  source: OnlineSource | null = null,
): string {
  if (!state.track) return '';
  return JSON.stringify(
    Object.fromEntries(
      infoSections(state.track, state.video).map((section) => {
        const notice = infoSectionNotice(state, section);
        if (notice && section !== 'file') return [t(`trackInfo.${section}`), t(notice)];
        if (section === 'tags' && state.metadata.status === 'ready')
          return [t('trackInfo.tags'), state.metadata.value.tags];
        const fields = Object.fromEntries(
          trackInfoRows(state, section, t, locale, source).map(({ label, values, missing }) => [
            t(label),
            values.length === 0
              ? t(missing ?? 'trackInfo.unknown')
              : values.length === 1
                ? values[0]
                : values,
          ]),
        );
        if (section === 'metadata' && state.rating.status === 'ready')
          fields[t('trackInfo.rating')] = String(state.rating.value.rating);
        return [t(`trackInfo.${section}`), fields];
      }),
    ),
    null,
    2,
  );
}

export function infoSectionNotice(state: TrackInfoState, section: InfoSection): MessageKey | null {
  if (section === 'audio' || section === 'source') return null;
  const data = state[section === 'credits' || section === 'tags' ? 'metadata' : section];
  if (data.status !== 'ready') {
    return section === 'statistics' && data.status === 'unavailable'
      ? 'trackInfo.noStatistics'
      : infoReadLabel(data.status);
  }
  if (section === 'file' && state.file.status === 'ready' && !state.file.value.exists) {
    return 'trackInfo.missingFile';
  }
  return null;
}
