import type { Track } from 'foo-webview-sdk';
import { MenuGroupHeader } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { createElement } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { Translate } from '../../i18n/translate.ts';
import type {
  ContextMenuBranch,
  ContextMenuEntry,
} from '../../kit/context-menu/contextMenuItems.ts';
import { playingMixAtom, type PlayingMix } from '../audioMix.ts';
import { currentTrackAtom } from '../playback.ts';
import type { AudioMix, SpatialMix } from '../../server/musicMix.ts';
import { readMixAddress } from '../../server/onlineAddress.ts';
import { useService } from '../../kit/useService.ts';
import { lossyKbps, qualityLabel, tierName } from '../musicPlatforms.ts';
import { musicStatusKey } from '../musicStatus.ts';
import { onlineLocalAtom, onlineUnblockedAtom } from '../onlineFailures.ts';
import { onlinePlaybackKey, qualitySwitchAtom, type QualitySwitch } from '../onlinePlayback.ts';
import { APPLE_MIX, ONLINE_QUALITY, onlineQualityKey } from '../onlineQuality.ts';
import {
  onlineKey,
  onlineRefOf,
  onlineSourceOf,
  onlineTracksAtom,
  type OnlineSource,
} from '../onlineTracks.ts';
import { trackKeyOf } from '../playbackContract.ts';
import {
  MUSIC_QUALITIES,
  type MusicPlatform,
  type MusicQuality,
  type MusicTrack,
} from '../../server/musicObjects.ts';
import { statusSource } from '../../server/musicProtocol.ts';
import { kiloHertz, measuredQuality, type FormatReading } from '../../track/trackFormat.ts';
import { nowPlayingAtom } from './nowPlaying.ts';
import { MixOption, QualityHead, QualityTier } from './QualityMenuParts.tsx';
import { SourceBadge } from './SourceBadge.tsx';

export interface QualityChoice {
  readonly quality: MusicQuality;
  /** 档位名：标准、高、无损、Hi-Res。有平台徽章的菜单画徽章，档位名留给读屏 */
  readonly name: string;
  /** 这一档的规格，不含体积 */
  readonly spec: string;
  /** 菜单右侧写的一个值：不能选时写原因（需要会员、暂无），有体积写体积，否则写规格；规格与徽章上的字相同时为空 */
  readonly detail: string;
  /** 曲目没有这一档、账号没有会员取不到，或者请求了这一档、取到的更低 */
  readonly disabled: boolean;
  /** 曲目没有这一档 */
  readonly missing: boolean;
  /** 设置里的默认音质 */
  readonly preferred: boolean;
  /** 这一档的比特率，由体积与时长折算；不知道时为 null */
  readonly kbps: number | null;
  readonly bytes: number | null;
}

export interface QualityMenuModel {
  readonly mix: MixMenu | null;
  /** 空间版本与普通档位互斥。还未确认的混音不显示已选中 */
  readonly selected: MusicQuality | SpatialMix | null;
  readonly platform: MusicPlatform;
  /** 编码对应的档位。空间混音也属于有损档，但菜单只勾选已确认的混音 */
  readonly current: MusicQuality;
  /** 音质标记按哪一档画：正在换的取目标档位，读出了实际档位取实际的，否则取请求的；补全的音质未知，为 null */
  readonly tier: MusicQuality | null;
  /** 实际或请求的档位名；补全的写「补全」 */
  readonly badge: string;
  /** 正在换成另一档：标记写目标档位 */
  readonly switching: boolean;
  /** 第三方补全的版本：标记写「补全」，实际音质未知 */
  readonly unblocked: boolean;
  readonly choices: readonly QualityChoice[];
  /** 能设为默认的档位与它在徽章上的写法；正在播放或请求的已是默认音质时为 null */
  readonly nextDefault: { readonly quality: MusicQuality; readonly name: string } | null;
}

export interface QualityMenuInput {
  readonly track: Pick<Track, 'path' | 'bitrate' | 'sampleRate'> & Partial<Pick<Track, 'codec'>>;
  /** 这一首的格式细节；读的不是这一首时按 pending 给 */
  readonly reading: FormatReading;
  readonly tracks: ReadonlyMap<string, MusicTrack | null>;
  /** 设置里的默认音质 */
  readonly preferred: MusicQuality;
  readonly preferredMix?: AudioMix;
  readonly mixes?: readonly SpatialMix[];
  readonly report?: PlayingMix | null;
  readonly unblocked: ReadonlySet<string>;
  readonly switching: QualitySwitch | null;
  /** 平台提供的档位，没有的不列；还不知道时省略，四档都列 */
  readonly tiers?: readonly MusicQuality[] | undefined;
  /** 平台有自己的徽章，档位照徽章上的名称写 */
  readonly branded?: boolean;
  /** 登录账号是不是会员；没登录或读不出时省略或为 null，会员档位不置灰 */
  readonly member?: boolean | null | undefined;
}

export interface MixChoice {
  readonly mix: SpatialMix;
  readonly name: string;
  readonly detail: string;
  readonly preferred: boolean;
  readonly reason?: string | undefined;
}

interface MixMenu {
  readonly fallback: MusicQuality;
  readonly confirmed: boolean;
  readonly requested: SpatialMix | undefined;
  readonly active: SpatialMix | null;
  readonly badge: string | null;
  readonly notice: string | null;
  readonly choices: readonly MixChoice[];
}

function mixMenu(input: QualityMenuInput, source: OnlineSource, t: Translate): MixMenu | null {
  if (!input.mixes?.length || !readMixAddress(input.track.path)) return null;
  const requested = source.mix;
  const report = input.report?.path === input.track.path ? input.report : null;
  const actual = requested ? (report ? report.actualMix : null) : 'stereo';
  const active = requested && actual === requested ? requested : null;
  const missing = requested !== undefined && actual === 'stereo';
  const notice = missing
    ? t('online.mix.fallback', { mix: t(`online.mix.name.${requested}`) })
    : actual === null
      ? t('online.mix.unknown')
      : actual === undefined
        ? t('online.mix.pending')
        : null;
  return {
    requested,
    fallback: source.quality,
    confirmed: actual !== undefined && actual !== null,
    active,
    badge: active ? t(`online.mix.badge.${active}`) : null,
    notice,
    choices: input.mixes.map((mix) => {
      const name = t(`online.mix.name.${mix}`);
      const absent =
        (missing && mix === requested) || report?.availableMixes?.includes(mix) === false;
      const checking = report !== null && report.actualMix === undefined;
      const reason = absent
        ? t('online.mix.missing', { mix: name })
        : checking
          ? t('online.mix.pending')
          : actual === null && mix === requested
            ? t('online.mix.unknown')
            : undefined;
      return {
        mix,
        name,
        reason,
        detail: absent ? t('online.qualityNone') : t(`online.mix.${mix}`),
        preferred: mix === input.preferredMix,
      };
    }),
  };
}

const rank = (quality: MusicQuality) => MUSIC_QUALITIES.indexOf(quality);

/** 字节数写成 MB，按 1024 进位、一位小数。规格与体积之间用半个字宽的空白（U+2002）隔开，不放符号 */
export const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

/**
 * fb2k 读出的实际档位（见 `measuredQuality`）与写法，有损写码率。还没读出、读不出时为 null。
 * 不用上游回报的档位：页面重载后正在播的那首也认得出，上游不报的档位（192k、256k AAC、经 LX 取的）也照实写
 */
function actualOf(
  track: Pick<Track, 'bitrate' | 'sampleRate'> & Partial<Pick<Track, 'codec'>>,
  reading: FormatReading,
  platform: MusicPlatform,
  t: Translate,
) {
  const quality = measuredQuality(track, reading, platform);
  if (!quality) return null;
  const lossless = quality === 'flac' || quality === 'flac24bit';
  return { quality, label: lossless ? t(`online.quality.${quality}`) : `${track.bitrate}k` };
}

/** 在线曲目的音质标记与菜单；不是在线曲目时为 null */
export function qualityMenuModel(input: QualityMenuInput, t: Translate): QualityMenuModel | null {
  const source = onlineSourceOf(input.track.path, input.unblocked);
  if (!source) return null;
  const requested = source.quality;
  const { platform } = source.ref;
  // 展示信息还没取到时不知道曲目有哪几档，都不置灰
  const info = input.tracks.get(onlineKey(source.ref)) ?? null;
  const offered = info?.qualities ?? null;
  const actual = source.unblocked ? null : actualOf(input.track, input.reading, platform, t);
  const mix = mixMenu(input, source, t);
  const change = input.switching?.from === input.track.path ? input.switching : null;
  const switching = change?.quality ?? null;
  const changingMix = change?.mix && change.mix !== 'stereo' ? change.mix : null;
  const grade = source.mix ? t('online.quality') : qualityLabel(t, platform, requested);
  const badge =
    changingMix !== null
      ? t(`online.mix.name.${changingMix}`)
      : switching !== null
        ? qualityLabel(t, platform, switching)
        : source.unblocked
          ? t('online.unblocked')
          : (mix?.badge ?? actual?.label ?? grade);
  const { tiers } = input;
  const listed = MUSIC_QUALITIES.filter(
    (quality) => !tiers || tiers.includes(quality) || quality === requested,
  );
  const playing = switching ?? (mix?.active ? '320k' : (actual?.quality ?? requested));
  // 实际档位可能不在平台列出的几档里，取不高于它的最高一档
  const current =
    listed.filter((quality) => rank(quality) <= rank(playing)).at(-1) ?? listed[0] ?? requested;
  const nameOf = (quality: MusicQuality) =>
    input.branded ? tierName(platform, quality) : t(`online.qualityName.${quality}`);
  const choices = listed.map((quality): QualityChoice => {
    const missing = quality !== requested && offered !== null && !offered.includes(quality);
    const lossy = lossyKbps(platform, quality);
    const spec =
      lossy !== null
        ? `${lossy}k`
        : platform === 'am'
          ? t(quality === 'flac' ? 'online.appleDetail.flac' : 'online.appleDetail.flac24bit')
          : t(quality === 'flac' ? 'online.qualityDetail.flac' : 'online.qualityDetail.flac24bit');
    const size = info?.sizes?.[quality];
    const lowered =
      (!source.mix || (mix?.confirmed === true && !mix.active)) &&
      quality === requested &&
      rank(current) < rank(quality) &&
      switching === null;
    const seconds = (info?.durationMs ?? 0) / 1000;
    // 正在放的就是这一档或更高时（如读的是已下载文件），它显然取得到，不算锁住
    const locked =
      !missing &&
      input.member === false &&
      info?.memberQualities?.includes(quality) === true &&
      !(actual && rank(quality) <= rank(actual.quality));
    const disabled = missing || locked || lowered;
    const detail = locked
      ? t('online.qualityMember')
      : disabled
        ? t('online.qualityNone')
        : size
          ? `${megabytes(size)} MB`
          : spec === nameOf(quality)
            ? ''
            : spec;
    return {
      quality,
      name: t(`online.qualityName.${quality}`),
      spec,
      detail,
      disabled,
      missing,
      preferred: quality === input.preferred,
      kbps: lossy ?? (size && seconds > 0 ? Math.round((size * 8) / seconds / 1000) : null),
      bytes: size ?? null,
    };
  });
  const confirmed = !source.mix || mix?.confirmed === true;
  const selected = confirmed ? (mix?.active ?? current) : null;
  const tier = mix?.active ? '320k' : (actual?.quality ?? (source.mix ? null : requested));
  return {
    platform,
    current,
    mix,
    selected,
    tier: changingMix || source.unblocked ? null : (switching ?? tier),
    badge,
    switching: switching !== null,
    unblocked: source.unblocked,
    choices,
    nextDefault:
      source.mix || requested === input.preferred || current === input.preferred
        ? null
        : { quality: current, name: nameOf(current) },
  };
}

/** 正在播放的实际规格，数值与单位分开；还没读出时为空 */
export type QualityFact = readonly [value: string, unit: string];

function factsOf(
  track: Track,
  reading: FormatReading,
  channels: string | null,
): readonly QualityFact[] {
  if (typeof reading === 'string') return [];
  const facts: QualityFact[] = [];
  if (reading.lossless && reading.bits !== null) facts.push([String(reading.bits), 'bit']);
  if (track.sampleRate > 0) facts.push([kiloHertz(track.sampleRate), 'kHz']);
  if (track.bitrate > 0) facts.push([String(track.bitrate), 'kbps']);
  if (channels && track.channels > 0) facts.push([String(track.channels), channels]);
  return facts;
}

export interface QualityMenu extends QualityMenuModel {
  readonly track: Track;
  /** 平台 LOGO 的地址；来源包没给时为 null */
  readonly logo: string | null;
  readonly facts: readonly QualityFact[];
  /** 正在播放的是已下载的文件 */
  readonly local: boolean;
  readonly trackGain?: string | null;
  /** 这一首的格式细节，读的不是这一首时为 pending */
  readonly reading: FormatReading;
  /** 换成另一档，从当前位置接着播；选的是当前档、置灰的档或正在换时不响应 */
  pick(value: MusicQuality | AudioMix): void;
  setDefault(): void;
}

/**
 * `track` 的音质菜单：标题栏、通栏与胶囊的标记和正在播放的右键菜单共用。`track` 是那一行此刻写的曲目，
 * 换曲的退场期间还是上一首，格式细节只在属于它时才用
 */
export function useQualityMenu(row: Track | null): QualityMenu | null {
  const playing = useAtomValueRawSync(currentTrackAtom);
  const preferredMix = useAtomValueRawSync(APPLE_MIX.atom);
  const report = useAtomValueRawSync(playingMixAtom);
  const t = useAtomValueRawSync(translateAtom);
  const { key, format, trackGain } = useAtomValueRawSync(nowPlayingAtom);
  const tracks = useAtomValueRawSync(onlineTracksAtom);
  const preferred = useAtomValueRawSync(ONLINE_QUALITY.atom);
  const unblocked = useAtomValueRawSync(onlineUnblockedAtom);
  const downloaded = useAtomValueRawSync(onlineLocalAtom);
  const switching = useAtomValueRawSync(qualitySwitchAtom);
  const status = useAtomValueRawSync(useService(musicStatusKey).state);
  const playback = useService(onlinePlaybackKey);
  const defaults = useService(onlineQualityKey);
  if (!row) return null;
  // 单曲页可能还拿着入队前生成的地址。当前曲目的操作必须指向已经换过混音的那一条
  const track = playing && trackKeyOf(playing) === trackKeyOf(row) ? playing : row;
  const reading = key === trackKeyOf(track) ? format : 'pending';
  const ref = onlineRefOf(track.path);
  const platform = ref?.platform;
  const source =
    platform && status.status === 'ready' ? statusSource(status.music, platform) : null;
  const model = qualityMenuModel(
    {
      track,
      reading,
      tracks,
      preferred,
      unblocked,
      switching,
      tiers: source?.capabilities.qualities,
      mixes: source?.capabilities.mixes,
      preferredMix,
      report,
      branded: platform === 'am' || !!source?.brand?.stripes,
      member: source?.account?.vip,
    },
    t,
  );
  if (!model) return null;
  return {
    ...model,
    track,
    logo: source?.brand?.logo ?? null,
    local:
      ref !== null &&
      playing?.path === track.path &&
      !model.switching &&
      downloaded.has(onlineKey(ref)),
    ...(playing?.path === track.path &&
      key === trackKeyOf(track) &&
      !model.switching &&
      trackGain !== undefined && { trackGain }),
    facts: model.switching
      ? []
      : factsOf(track, reading, model.mix ? t('online.mix.channels') : null),
    reading,
    pick(value) {
      if (switching || value === model.selected) return;
      const regular = model.choices.find((item) => item.quality === value);
      const spatial = model.mix?.choices.find((item) => item.mix === value);
      const off = value === 'stereo' && model.mix?.requested;
      if (regular?.disabled || spatial?.reason || (!regular && !spatial && !off)) return;
      const quality = regular?.quality ?? model.mix?.fallback;
      if (!quality) return;
      const nextMix = off ? 'stereo' : spatial?.mix;
      void playback.switchQuality(quality, track.path, nextMix);
    },
    setDefault() {
      if (model.nextDefault) void defaults.set(model.nextDefault.quality);
    },
  };
}

function mixCommands(menu: QualityMenu, t: Translate): ContextMenuEntry[] {
  if (!menu.mix) return [];
  const group: ContextMenuEntry[] = [
    { kind: 'separator', id: 'mix-divider' },
    {
      kind: 'status',
      id: 'mix-title',
      label: t('online.mix.section'),
      view: createElement(MenuGroupHeader, null, t('online.mix.section')),
    },
  ];
  for (const choice of menu.mix.choices) {
    group.push({
      kind: 'command',
      id: `mix-${choice.mix}`,
      label: choice.name,
      view: createElement(MixOption, { choice }),
      detail: choice.detail,
      disabled: !!choice.reason,
      reason: choice.reason,
      check: 'radio',
      checked: choice.mix === menu.selected,
      onSelect: () => menu.pick(choice.mix),
    });
  }
  if (menu.mix.requested)
    group.push({
      kind: 'command',
      id: 'mix-stereo',
      label: t('online.mix.off'),
      detail: tierName(menu.platform, menu.mix.fallback),
      onSelect: () => menu.pick('stereo'),
    });
  return group;
}

/** 正在播放的右键菜单里的「音质」子菜单，与标记点开的菜单同样几项；窄窗不放标记时从这里换 */
export function qualityBranch(menu: QualityMenu, t: Translate): ContextMenuBranch {
  return {
    kind: 'submenu',
    id: 'quality',
    label: t('online.quality'),
    mark: createElement(SourceBadge, {
      track: menu.track,
      menu,
      size: 'small',
      showDetail: false,
      label: menu.unblocked ? menu.badge : undefined,
    }),
    items: [
      {
        kind: 'status',
        id: 'quality-current',
        label: menu.badge,
        view: createElement(QualityHead, { menu }),
      },
      { kind: 'separator', id: 'quality-current-divider' },
      ...menu.choices.map((choice) => ({
        kind: 'command' as const,
        id: `quality-${choice.quality}`,
        label: choice.name,
        view: createElement(QualityTier, { menu, choice }),
        detail: choice.detail,
        disabled: choice.disabled,
        check: 'radio' as const,
        checked: choice.quality === menu.selected,
        onSelect: () => menu.pick(choice.quality),
      })),
      ...mixCommands(menu, t),
      ...(menu.nextDefault
        ? [
            { kind: 'separator' as const, id: 'quality-default-divider' },
            {
              kind: 'command' as const,
              id: 'quality-default',
              label: t('online.setDefaultQuality', { quality: menu.nextDefault.name }),
              onSelect: () => menu.setDefault(),
            },
          ]
        : []),
    ],
  };
}
