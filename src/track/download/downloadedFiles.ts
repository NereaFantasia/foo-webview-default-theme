// 媒体库里下载来的曲目：带 `ONLINE_SOURCE` 的文件，各自的来源与实际档位

import type { LibraryTrack } from 'foo-webview-sdk';
import type { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { evalBatchRows } from '../../host/evalBatchRows.ts';
import { settle } from '../../host/hostCall.ts';
import {
  LIBRARY_COALESCE_MS,
  onLibraryChanged,
  trackPathOf,
  type LibraryEventsFace,
} from '../../host/libraryContract.ts';
import type { Store } from '../../kit/store.ts';
import { lossyKbps } from '../../playback/musicPlatforms.ts';
import type { MusicPlatform, MusicQuality, MusicRef } from '../../server/musicObjects.ts';
import { FORMAT_PATTERN, measuredQuality, parseFormatDetail } from '../trackFormat.ts';
import { parseSourceMark } from './tags.ts';

const TRACK_LIMIT = 1_000_000;
const PATTERN = `%online_source%|${FORMAT_PATTERN}|[%replaygain_track_gain%]`;

export interface DownloadedFile {
  readonly track: LibraryTrack;
  /** 来源标记认不出，或是整轨文件里的一首时为 null */
  readonly ref: MusicRef | null;
  /** 文件的实际档位；读不出时为 null */
  readonly quality: MusicQuality | null;
  /** 文件里写有曲目增益 */
  readonly gain: boolean;
}

/** 键是 `fileKey` */
export type DownloadedFiles = ReadonlyMap<string, DownloadedFile>;

export interface DownloadedFilesHost {
  readonly library: Pick<typeof fb.library, 'search'>;
  readonly titleformat: Pick<typeof fb.titleformat, 'evalBatch'>;
  readonly events: LibraryEventsFace;
}

/** Windows 的路径不分大小写 */
export const fileKey = (path: string) => path.toLowerCase();

/** 与平台报的档位比较时用的档位：平台只有一档有损时，有损文件按最高的有损档计，不看比特率 */
export function comparableTier(platform: MusicPlatform, quality: MusicQuality): MusicQuality {
  const single = lossyKbps(platform, '128k') === lossyKbps(platform, '320k');
  return quality === '128k' && single ? '320k' : quality;
}

function describe(track: LibraryTrack, result: string | undefined): DownloadedFile {
  const [mark, encoding, bits, gain] = result?.split('|') ?? [];
  const ref = track.subsong ? null : parseSourceMark(mark);
  const detail = parseFormatDetail(`${encoding}|${bits}`);
  return {
    track,
    ref,
    quality: ref && measuredQuality(track, detail, ref.platform),
    gain: !!gain,
  };
}

/** `wanted` 为真时才读，媒体库变更后重读；`hostReady` 兑现前不读 */
export function startDownloadedFiles(
  store: Store,
  host: DownloadedFilesHost,
  wanted: Atom<boolean>,
  hostReady: Promise<unknown> | undefined,
) {
  const files = atom<DownloadedFiles | null>(null);
  let latest: Promise<void> | null = null;
  let reads = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function read(): Promise<void> {
    const mine = (reads += 1);
    const alive = () => mine === reads;
    await hostReady;
    const found = await settle(() => host.library.search('online_source PRESENT', TRACK_LIMIT));
    if (!alive()) return;
    if (!found?.success) {
      latest = null;
      return;
    }
    // 不限字段时每行都是完整的
    const tracks = found.tracks as LibraryTrack[];
    const rows = tracks.length
      ? await evalBatchRows(host, PATTERN, tracks.map(trackPathOf), alive)
      : [];
    if (!alive()) return;
    store.set(
      files,
      new Map(
        tracks.map((track, at) => {
          const row = rows?.[at];
          return [
            fileKey(track.absolutePath),
            describe(track, row?.success ? row.result : undefined),
          ];
        }),
      ),
    );
  }

  /** 读过一次后兑现；还没读过或上次没读成时现在读 */
  const ready = () => (latest ??= read());
  const follow = () => {
    if (store.get(wanted)) void ready();
  };
  const offs = [
    store.sub(wanted, follow),
    onLibraryChanged(host.events, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        latest = null;
        follow();
      }, LIBRARY_COALESCE_MS);
    }),
  ];
  follow();

  return {
    /** 还没读过时为 null */
    files: files as Atom<DownloadedFiles | null>,
    ready,
    dispose() {
      reads += 1;
      clearTimeout(timer);
      for (const off of offs) off();
    },
  };
}
