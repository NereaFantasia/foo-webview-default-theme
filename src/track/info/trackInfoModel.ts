import type { Track } from 'foo-webview-sdk';
import type { fb, MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { trackAbilities, trackOrigin } from '../../host/trackOrigin.ts';
import type { MusicAbout, MusicFacts } from '../../server/musicFacts.ts';
import { isVideoPath } from '../mediaKind.ts';

type SuccessOf<T extends (...args: never[]) => unknown> = Extract<
  Awaited<ReturnType<T>>,
  { success: true }
>;

export type InfoRead<T> =
  | { readonly status: 'idle' | 'loading' | 'failed' | 'unavailable' | 'notApplicable' }
  | { readonly status: 'ready'; readonly value: T };

export type InfoMetadata = SuccessOf<typeof fb.metadata.read>;
export type InfoFile = SuccessOf<typeof fb.file.getInfo>;
export type InfoStatistics = SuccessOf<typeof fb.playcount.get>['results'][number];
export type InfoReplayGain = SuccessOf<typeof fb.replaygain.get>['results'][number];
export type InfoRating = SuccessOf<typeof fb.rating.get>;
/** 本地视频文件的容器信息 */
export type InfoContainer = SuccessOf<typeof fb.media.getContainerInfo>;

/** 视频轨：本地文件另带整个容器的信息，在线视频另带所在的档名，如「1080P 高码率」 */
export interface InfoVideo extends MediaContainerTrack {
  readonly container?: InfoContainer;
  readonly tier?: string;
}

export interface InfoAudioExtras {
  readonly bitDepth?: string;
  readonly encoding?: string;
  /** 编码器的名称与版本 */
  readonly tool?: string;
  /** 解码后音频数据的 MD5，编码器写进文件的才有 */
  readonly md5?: string;
}

export type InfoSection =
  | 'metadata'
  | 'source'
  | 'audio'
  | 'video'
  | 'credits'
  | 'file'
  | 'statistics'
  | 'replayGain'
  | 'tags';
export const INFO_SECTIONS: readonly InfoSection[] = [
  'metadata',
  'source',
  'audio',
  'video',
  'credits',
  'file',
  'statistics',
  'replayGain',
  'tags',
];

/** 来源不列文件细节时（在线曲目）去掉的几节 */
const FILE_DETAILS: readonly InfoSection[] = ['file', 'statistics', 'replayGain'];

/**
 * 这首曲目显示哪几节，顺序同 `INFO_SECTIONS`。「来源」只有在线曲目有。「视频」给视频扩展名的文件，
 * 读到容器里没有视频轨（`video` 为不适用）时不出；在线曲目在开始读画面参数之后才出
 */
export function infoSections(
  track: Pick<Track, 'path'> | null,
  video?: InfoRead<InfoVideo>,
): readonly InfoSection[] {
  const online = track !== null && trackOrigin(track.path) === 'online';
  const details = !track || trackAbilities(track.path).fileDetails;
  const reading =
    video !== undefined && video.status !== 'idle' && video.status !== 'notApplicable';
  const hasVideo =
    track !== null &&
    (online ? reading : isVideoPath(track.path) && video?.status !== 'notApplicable');
  return INFO_SECTIONS.filter(
    (section) =>
      (section !== 'source' || online) &&
      (section !== 'video' || hasVideo) &&
      (details || !FILE_DETAILS.includes(section)),
  );
}

export interface TrackInfoState {
  readonly track: Track | null;
  readonly metadata: InfoRead<InfoMetadata>;
  readonly audio: InfoRead<InfoAudioExtras>;
  readonly video: InfoRead<InfoVideo>;
  readonly file: InfoRead<InfoFile>;
  readonly statistics: InfoRead<InfoStatistics>;
  readonly replayGain: InfoRead<InfoReplayGain>;
  readonly rating: InfoRead<InfoRating>;
  /** 在线曲目的热度与制作名单 */
  readonly facts: InfoRead<MusicFacts>;
  /** 这首在线曲目在本机的收听记录里记了几次 */
  readonly plays: InfoRead<number>;
  /** 平台对这首在线曲目的介绍与音频分析 */
  readonly about: InfoRead<MusicAbout>;
  readonly tagSource: 'host' | 'file';
  /** 正在补读并复制全部字段 */
  readonly copying: boolean;
}

export function emptyTrackInfo(track: Track | null): TrackInfoState {
  return {
    track,
    metadata: { status: 'idle' },
    audio: { status: 'idle' },
    video: { status: 'idle' },
    file: { status: 'idle' },
    statistics: { status: 'idle' },
    replayGain: { status: 'idle' },
    rating: { status: 'idle' },
    facts: { status: 'idle' },
    plays: { status: 'idle' },
    about: { status: 'idle' },
    tagSource: 'host',
    copying: false,
  };
}

export function infoFilePath(track: Track): string | null {
  if (trackOrigin(track.path) !== 'file') return null;
  const path = track.absolutePath;
  return /^(?:[a-z]:[\\/]|\\\\|\/)/i.test(path) ? path : null;
}

export function infoTitle(track: Track): string {
  if (track.title) return track.title;
  const name = (track.absolutePath || track.path).split(/[\\/]/).pop() ?? '';
  return name.replace(/\.[^.]+$/, '') || track.path;
}

export function infoIdentity(state: TrackInfoState): Track | null {
  const { track, metadata } = state;
  if (!track || metadata.status !== 'ready') return track;
  const tags = infoTags(metadata.value.tags);
  const artists = [...findInfoTag(tags, ['ARTIST'])];
  return {
    ...track,
    title: findInfoTag(tags, ['TITLE'])[0] ?? '',
    artist: artists.join(', '),
    artists,
    album: findInfoTag(tags, ['ALBUM'])[0] ?? '',
  };
}

export interface InfoTag {
  readonly name: string;
  readonly values: readonly string[];
}

/** 数组保持原顺序；逗号属于值，不拿它拆分艺人 */
export function infoTags(tags: InfoMetadata['tags']): readonly InfoTag[] {
  return Object.entries(tags).map(([name, value]) => ({
    name,
    values: (Array.isArray(value) ? value : [value]).map((item) =>
      typeof item === 'string' ? item : JSON.stringify(item),
    ),
  }));
}

export function findInfoTag(tags: readonly InfoTag[], names: readonly string[]): readonly string[] {
  return tags.filter((tag) => names.includes(tag.name.toUpperCase())).flatMap((tag) => tag.values);
}

export function filterInfoTags(tags: readonly InfoTag[], query: string): readonly InfoTag[] {
  const term = query.trim().toLocaleLowerCase();
  return tags.filter((tag) =>
    [tag.name, ...tag.values].some((value) => value.toLocaleLowerCase().includes(term)),
  );
}

/** JSON 数组在剪贴板里仍能区分单个含分隔符的值与多个值 */
export function copyInfoTags(tags: readonly InfoTag[]): string {
  return JSON.stringify(
    Object.fromEntries(
      tags.map(({ name, values }) => [name, values.length === 1 ? values[0] : values]),
    ),
    null,
    2,
  );
}
