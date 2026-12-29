import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import type { AudioMix, SpatialMix } from '../server/musicMix.ts';
import { statusSource } from '../server/musicProtocol.ts';
import type { MusicStatusService } from './musicStatus.ts';
import { readMixAddress, readOnlineAddress } from '../server/onlineAddress.ts';
import type { AppleMusicService } from './appleMusic.ts';
import type { MusicClient } from './musicClient.ts';
import { currentTrackAtom, playbackAtom } from './playback.ts';
import { trackKeyOf, type PlaybackState } from './playbackContract.ts';

export interface PlayingMix {
  readonly path: string;
  readonly generation: number;
  /** 路由尚未确认时为 undefined，无法确定时为 null */
  readonly actualMix?: AudioMix | null;
  readonly availableMixes?: readonly SpatialMix[];
  readonly dynamicsKey?: string;
}

const stateAtom = atom<PlayingMix | null>(null);
export const playingMixAtom: Atom<PlayingMix | null> = atom((get) => get(stateAtom));

/** 只查询宿主正在播放的地址。首个媒体响应和换曲事件可能交错，暂时没有记录时短暂补读 */
export function startAudioMix(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'audioMix'>;
    readonly port: Atom<number | null>;
    readonly apple: Pick<AppleMusicService, 'installed' | 'account'>;
    readonly status: Pick<MusicStatusService, 'state'>;
    readonly playback?: Atom<Pick<PlaybackState, 'track' | 'trackGeneration'>>;
  },
) {
  const { client, port, apple, playback = playbackAtom } = deps;
  const pathAtom = atom((get) => get(playback).track?.path ?? '');
  const generationAtom = atom((get) => get(playback).trackGeneration);
  const supported = atom((get) => {
    const status = get(deps.status.state);
    return (
      status.status === 'ready' && !!statusSource(status.music, 'am')?.capabilities.mixes?.length
    );
  });
  const target = atom((get) => {
    const path = get(pathAtom);
    const address = readMixAddress(path);
    if (!address || address.port !== get(port) || !get(apple.installed) || !get(supported))
      return null;
    const account = get(apple.account);
    if (account.status === 'signed-out' || account.status === 'expired') return null;
    return { path, generation: get(generationAtom), mix: address.mix ?? 'stereo' };
  });
  let request: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    request?.abort();
    clearTimeout(retry);
  }

  function follow() {
    cancel();
    const active = store.get(target);
    if (!active) {
      store.set(stateAtom, null);
      return;
    }
    const { path, generation, mix } = active;
    store.set(stateAtom, { path, generation });
    request = new AbortController();
    const { signal } = request;
    const read = async (attempt: number) => {
      const result = await client.audioMix(path, { signal, timeoutMs: 2000 }).catch(() => null);
      if (signal.aborted) return;
      const actual = result?.actualMix;
      if (actual === null && attempt < 2) {
        retry = setTimeout(() => void read(attempt + 1), attempt === 0 ? 100 : 400);
        return;
      }
      const actualMix = actual === mix || actual === 'stereo' ? actual : null;
      const availableMixes = actualMix ? result?.availableMixes : undefined;
      const dynamicsKey =
        actualMix && readMixAddress(path)?.loudness ? result?.dynamicsKey : undefined;
      store.set(stateAtom, {
        path,
        generation,
        actualMix,
        ...(availableMixes && { availableMixes }),
        ...(dynamicsKey && { dynamicsKey }),
      });
    };
    void read(0);
  }

  const off = store.sub(target, follow);
  follow();
  return {
    dispose() {
      off();
      cancel();
      store.set(stateAtom, null);
    },
  };
}

interface AudioTrack extends Track {
  readonly actualMix?: AudioMix | null;
  readonly mixGeneration?: number;
  readonly dynamicsKey?: string;
}

/** 分析只复用同一混音。等待来源确认期间先撤下旧读数，未确认的音频仅在本次播放内复用 */
export function analysisTrack(track: Atom<Track | null>): Atom<AudioTrack | null> {
  return atom((get) => {
    const row = get(track);
    if (!row) return row;
    const address = readOnlineAddress(row.path);
    if (!address?.mix && !address?.loudness) return row;
    const report = get(playingMixAtom);
    // 选中另一首立体声歌曲时仍可查展示缓存，不能借用正在播放的版本键
    if (report?.path !== row.path)
      return !address.mix && get(currentTrackAtom)?.path !== row.path ? row : null;
    if (report.actualMix === undefined) return null;
    return {
      ...row,
      actualMix: report.actualMix,
      mixGeneration: report.generation,
      ...(report.dynamicsKey && { dynamicsKey: report.dynamicsKey }),
    };
  });
}

/** 内存和存档共用混音后缀。立体声沿用原键，null 表示没有可复用的身份 */
export function mixSuffix(track: Pick<AudioTrack, 'path' | 'actualMix'>): string | null {
  const requested = readOnlineAddress(track.path)?.mix;
  if (!requested || track.actualMix === 'stereo') return '';
  return track.actualMix === requested ? `|${requested}` : null;
}

export function audioKeyOf(track: AudioTrack | null): string {
  if (!track?.path) return '';
  const suffix = mixSuffix(track);
  return suffix === null ? `${track.path}|${track.mixGeneration}` : trackKeyOf(track) + suffix;
}
