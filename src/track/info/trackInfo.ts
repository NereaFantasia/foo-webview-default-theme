import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { hostCommand, settle } from '../../host/hostCall.ts';
import { hasPlaycountComponent } from '../../host/installedComponents.ts';
import { waitForHost } from '../../host/waitForHost.ts';
import type { Translate } from '../../i18n/translate.ts';
import { briefNoticeAtom } from '../../kit/briefNotice.ts';
import type { Store } from '../../kit/store.ts';
import { copyInfoFields } from './trackInfoRows.ts';
import { onlineUnblockedAtom } from '../../playback/onlineFailures.ts';
import {
  onlineInfoOf,
  onlineRefOf,
  onlineSourceOf,
  onlineTracksAtom,
  onlineVideoTrack,
} from '../../playback/onlineTracks.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import type { MusicAbout, MusicFacts } from '../../server/musicFacts.ts';
import type { MusicRef } from '../../server/musicObjects.ts';
import type { MusicVideoFormat } from '../../server/musicVideo.ts';
import {
  copyInfoTags,
  emptyTrackInfo,
  infoFilePath,
  infoTags,
  type InfoRead,
  type TrackInfoState,
} from './trackInfoModel.ts';
import { trackAbilities } from '../../host/trackOrigin.ts';
import { isVideoPath } from '../mediaKind.ts';

export interface TrackInfoDeps {
  readonly track: Atom<Track | null>;
  readonly active: Atom<boolean>;
  /** 打开就读文件的大小与修改时间；缺省只在复制全部字段时读 */
  readonly readsFile?: boolean;
  /** 在线视频的画面参数，来源不报时答 null；不给时在线曲目不出「视频」节 */
  readonly videoFormat?: (ref: MusicRef) => Promise<MusicVideoFormat | null>;
  /** 在线曲目的热度与制作名单，平台没有时答 null */
  readonly facts?: (ref: MusicRef) => Promise<MusicFacts | null>;
  /** 在线曲目在本机放过几次 */
  readonly plays?: (ref: MusicRef) => Promise<number>;
  /** 平台对曲目的介绍与音频分析，没有时答 null */
  readonly about?: (ref: MusicRef) => Promise<MusicAbout | null>;
}

export type TrackInfoHost = Pick<
  typeof fb,
  | 'metadata'
  | 'titleformat'
  | 'media'
  | 'file'
  | 'config'
  | 'playcount'
  | 'replaygain'
  | 'rating'
  | 'clipboard'
  | 'shell'
  | 'on'
  | 'isAvailable'
  | 'ready'
>;

export interface TrackInfoService {
  readonly state: Atom<TrackInfoState>;
  readonly ready: Promise<void>;
  refresh(): void;
  /** 复制的结果用右下角的通知报出 */
  copy(text: string): Promise<boolean>;
  copyTags(): Promise<boolean>;
  copyAll(t: Translate, locale: string): Promise<boolean>;
  openFolder(): Promise<boolean>;
  dispose(): void;
}

const AUDIO_FIELDS = {
  bitDepth: '%__bitspersample%',
  encoding: '%__encoding%',
  tool: '%__tool%',
  md5: '%__md5%',
};
/** 选中一首后停这么久（毫秒）才取在线资料，连续换选时中间的那些不向平台请求 */
const FACTS_DELAY_MS = 300;
const formattedValue = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' && value !== '?' ? value : undefined;

function failedRead(answer: { code?: string } | null): InfoRead<never> {
  return {
    status:
      answer?.code === 'NOT_SUPPORTED' || answer?.code === 'METHOD_NOT_FOUND'
        ? 'unavailable'
        : 'failed',
  };
}

export function startTrackInfo(
  store: Store,
  deps: TrackInfoDeps,
  host: TrackInfoHost = fb,
): TrackInfoService {
  const state = atom(emptyTrackInfo(store.get(deps.track)));
  const waiter = waitForHost(host);
  let disposed = false;
  let connected = false;
  let generation = 0;
  let active = false;
  let track: Track | null = null;
  let reads: Promise<void>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let components: Promise<Awaited<ReturnType<typeof host.config.getComponents>> | null> | undefined;
  const offs: (() => void)[] = [];

  const valid = (id: number) => !disposed && active && id === generation;
  function update(id: number, patch: Partial<TrackInfoState>) {
    if (valid(id)) store.set(state, (current) => ({ ...current, ...patch }));
  }

  async function loadMetadata(target: Track, id: number, raw: boolean) {
    const answer = await settle(() =>
      raw ? host.metadata.readRaw(target.handle) : host.metadata.read(target.handle),
    );
    update(id, {
      metadata: answer?.success === true ? { status: 'ready', value: answer } : failedRead(answer),
      tagSource: raw ? 'file' : 'host',
    });
  }

  async function loadAudio(target: Track, id: number) {
    const answer = await settle(() => host.titleformat.evalFields(target.handle, AUDIO_FIELDS));
    update(id, {
      audio:
        answer?.success === true && answer.infoAvailable !== false
          ? {
              status: 'ready',
              value: {
                bitDepth: formattedValue(answer['bitDepth']),
                encoding: formattedValue(answer['encoding']),
                tool: formattedValue(answer['tool']),
                md5: formattedValue(answer['md5']),
              },
            }
          : failedRead(answer?.success === false ? answer : null),
    });
  }

  async function loadVideo(target: Track, id: number) {
    const answer = await settle(() => host.media.getContainerInfo(target.handle));
    const video =
      answer?.success === true ? answer.tracks.find((item) => item.type === 'video') : undefined;
    update(id, {
      video:
        answer?.success === true
          ? video
            ? { status: 'ready', value: { ...video, container: answer } }
            : { status: 'notApplicable' }
          : failedRead(answer),
    });
  }

  /** 在线曲目带画面时读画面参数；曲目不带画面或还不知道带不带时答 false */
  function loadOnlineVideo(target: Track, id: number): boolean {
    const ref = onlineRefOf(target.path);
    const read = deps.videoFormat;
    if (!ref || !read || !onlineInfoOf(target.path, store.get(onlineTracksAtom))?.video)
      return false;
    update(id, { video: { status: 'loading' } });
    reads.push(
      read(ref).then(
        (format) =>
          update(id, {
            video: format
              ? {
                  status: 'ready',
                  value: {
                    ...onlineVideoTrack(format),
                    ...(format.tier ? { tier: format.tier.name } : {}),
                  },
                }
              : { status: 'unavailable' },
          }),
        () => update(id, { video: { status: 'failed' } }),
      ),
    );
    return true;
  }

  /** 热度、制作名单与播放次数；两样各取各的 */
  async function loadFacts(target: Track, id: number) {
    const ref = onlineRefOf(target.path);
    if (!ref || !deps.facts || !deps.plays) return;
    update(id, { facts: { status: 'loading' }, plays: { status: 'loading' } });
    await new Promise((resolve) => setTimeout(resolve, FACTS_DELAY_MS));
    if (!valid(id)) return;
    await Promise.all([
      deps.facts(ref).then(
        (value) =>
          update(id, { facts: value ? { status: 'ready', value } : { status: 'notApplicable' } }),
        () => update(id, { facts: { status: 'failed' } }),
      ),
      deps.plays(ref).then(
        (value) => update(id, { plays: { status: 'ready', value } }),
        () => update(id, { plays: { status: 'failed' } }),
      ),
    ]);
  }

  /** 介绍与音频分析 */
  async function loadAbout(target: Track, id: number) {
    const ref = onlineRefOf(target.path);
    if (!ref || !deps.about || store.get(state).about.status === 'ready') return;
    update(id, { about: { status: 'loading' } });
    await new Promise((resolve) => setTimeout(resolve, FACTS_DELAY_MS));
    if (!valid(id)) return;
    await deps.about(ref).then(
      (value) =>
        update(id, { about: value ? { status: 'ready', value } : { status: 'notApplicable' } }),
      () => update(id, { about: { status: 'failed' } }),
    );
  }

  async function loadRating(target: Track, id: number) {
    const answer = await settle(() => host.rating.get(target.handle));
    update(id, {
      rating: answer?.success === true ? { status: 'ready', value: answer } : failedRead(answer),
    });
  }

  async function loadFile(target: Track, id: number) {
    const path = infoFilePath(target);
    if (!path) {
      update(id, { file: { status: 'notApplicable' } });
      return;
    }
    const answer = await settle(() => host.file.getInfo(path));
    update(id, {
      file: answer?.success === true ? { status: 'ready', value: answer } : failedRead(answer),
    });
  }

  async function loadStatistics(target: Track, id: number) {
    components ??= settle(() => host.config.getComponents());
    const installed = await components;
    if (!valid(id)) return;
    if (!installed || installed.success === false) {
      components = undefined;
      update(id, { statistics: failedRead(installed) });
      return;
    }
    const available = hasPlaycountComponent(installed.components);
    if (!available) {
      update(id, { statistics: { status: 'unavailable' } });
      return;
    }
    const answer = await settle(() => host.playcount.get(target.handle));
    const row = answer?.success === true ? answer.results[0] : undefined;
    update(id, {
      statistics: row?.success
        ? { status: 'ready', value: row }
        : failedRead(answer?.success === false ? answer : null),
    });
  }

  async function loadReplayGain(target: Track, id: number) {
    const answer = await settle(() => host.replaygain.get(target.handle));
    const row = answer?.success === true ? answer.results[0] : undefined;
    update(id, {
      replayGain: row?.success
        ? { status: 'ready', value: row }
        : failedRead(answer?.success === false ? answer : null),
    });
  }

  const LOADERS = { file: loadFile, statistics: loadStatistics, replayGain: loadReplayGain };
  function loadSections(withFile = deps.readsFile ?? false) {
    if (!connected || !active || !track || disposed || !trackAbilities(track.path).opensLocally)
      return;
    const target = track;
    const id = generation;
    for (const key of ['file', 'statistics', 'replayGain'] as const) {
      if ((key === 'file' && !withFile) || store.get(state)[key].status !== 'idle') continue;
      update(id, { [key]: { status: 'loading' } });
      reads.push(LOADERS[key](target, id));
    }
  }

  function load() {
    generation += 1;
    reads = [];
    const id = generation;
    const { about, track: before } = store.get(state);
    // 同一首读到过的介绍留着：页面藏起再显示时不重取，依赖它的几节不闪
    const kept = about.status === 'ready' && trackKeyOf(before) === trackKeyOf(track);
    store.set(state, { ...emptyTrackInfo(track), ...(kept ? { about } : {}) });
    if (!connected || !active || !track || disposed) return;
    // 网络流不能交给同步打开文件的端点，否则网络超时会阻塞宿主主线程
    if (!trackAbilities(track.path).opensLocally) {
      const skipped = { status: 'notApplicable' } as const;
      update(id, {
        metadata: skipped,
        audio: skipped,
        video: skipped,
        file: skipped,
        statistics: skipped,
        replayGain: skipped,
        rating: skipped,
      });
      loadOnlineVideo(track, id);
      void loadFacts(track, id);
      void loadAbout(track, id);
      return;
    }
    const video = isVideoPath(track.path);
    update(id, {
      metadata: { status: 'loading' },
      audio: { status: 'loading' },
      video: { status: video ? 'loading' : 'notApplicable' },
      rating: { status: 'loading' },
    });
    reads.push(loadMetadata(track, id, false), loadAudio(track, id), loadRating(track, id));
    if (video) reads.push(loadVideo(track, id));
    loadSections();
  }

  function follow() {
    if (disposed) return;
    const next = store.get(deps.track);
    const visible = store.get(deps.active);
    if (next === track && active === visible) return;
    // 播放、暂停与换音质时会重新报来同一首：读到的都还有效，清空会让整页闪一下
    const same = active === visible && next !== null && trackKeyOf(next) === trackKeyOf(track);
    track = next;
    active = visible;
    if (same) {
      store.set(state, (current) => ({ ...current, track: next }));
      // 这首的地址或展示信息变了，上次没取到的介绍再取一次
      if (next && store.get(state).about.status === 'failed') void loadAbout(next, generation);
      return;
    }
    clearTimeout(timer);
    load();
  }

  /** 把读过的重读一遍，读到之前留着原来的，不清空。`raw` 为真时标签从文件读 */
  function reload(raw: boolean) {
    if (!active || !track || disposed) return;
    generation += 1;
    const id = generation;
    const target = track;
    const current = store.get(state);
    update(id, { copying: false });
    reads = [loadMetadata(target, id, raw), loadAudio(target, id), loadRating(target, id)];
    if (isVideoPath(target.path)) reads.push(loadVideo(target, id));
    for (const key of ['file', 'statistics', 'replayGain'] as const)
      if (current[key].status !== 'idle') reads.push(LOADERS[key](target, id));
  }

  /** 在线曲目与网络流显示的都不来自宿主的曲目信息，不必重读 */
  function invalidate() {
    if (!active || disposed || !track || !trackAbilities(track.path).opensLocally) return;
    clearTimeout(timer);
    timer = setTimeout(() => reload(false), 60);
  }

  async function copy(text: string): Promise<boolean> {
    if (disposed) return false;
    const success = await hostCommand(() => host.clipboard.write(text));
    if (!disposed)
      store.set(briefNoticeAtom, { text: success ? 'trackInfo.copied' : 'trackInfo.copyFailed' });
    return success;
  }

  // 在线曲目的信息可能晚于这一页到（如启动后恢复的队列）。到了说明本地服务已连上：看它带不带画面，
  // 没取到的资料再取一次
  function recheckOnline() {
    if (!track || !valid(generation)) return;
    const { video, facts } = store.get(state);
    if (video.status === 'notApplicable') loadOnlineVideo(track, generation);
    if (facts.status === 'failed') void loadFacts(track, generation);
  }

  offs.push(
    store.sub(deps.track, follow),
    store.sub(deps.active, follow),
    store.sub(onlineTracksAtom, recheckOnline),
  );
  follow();
  const ready = (async () => {
    if (!(await waiter.done) || disposed) return;
    connected = true;
    offs.push(
      host.on('metadb:changed', (event) => {
        if (
          track &&
          (event.count > event.tracks.length ||
            event.tracks.some((item) => item.handle === track?.handle))
        )
          invalidate();
      }),
      host.on('metadata:writeComplete', (event) => {
        if (
          event.success &&
          track &&
          event.subsong === track.subsong &&
          [track.handle, track.path, track.absolutePath].includes(event.path)
        )
          invalidate();
      }),
    );
    load();
  })();

  return {
    state,
    ready,
    refresh() {
      if (!disposed) {
        clearTimeout(timer);
        reload(true);
      }
    },
    copy,
    copyTags() {
      const data = store.get(state).metadata;
      return data.status === 'ready'
        ? copy(copyInfoTags(infoTags(data.value.tags)))
        : Promise.resolve(false);
    },
    async copyAll(t, locale) {
      const id = generation;
      if (!valid(id) || !connected || !track || store.get(state).copying) return false;
      update(id, { copying: true });
      loadSections(true);
      await Promise.all(reads);
      update(id, { copying: false });
      if (!valid(id)) return false;
      const source = onlineSourceOf(track.path, store.get(onlineUnblockedAtom));
      return copy(copyInfoFields(store.get(state), t, locale, source));
    },
    async openFolder() {
      const path = track && infoFilePath(track);
      if (disposed || !path) return false;
      const success = await hostCommand(() => host.shell.showInExplorer(path));
      if (!success && !disposed) store.set(briefNoticeAtom, { text: 'trackInfo.openFailed' });
      return success;
    },
    dispose() {
      disposed = true;
      generation += 1;
      waiter.cancel();
      clearTimeout(timer);
      for (const off of offs.splice(0)) off();
    },
  };
}
