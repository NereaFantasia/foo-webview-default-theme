import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { coverPathOf } from '../../covers/coverPath.ts';
import { trackAlbumKeyOf } from '../../host/libraryContract.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { onlineTracksAtom } from '../../playback/onlineTracks.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { durationText } from '../../table/cellText.ts';
import { displayOf } from '../../track/displayTrack.ts';
import type { CoverflowItem, PlayedItem } from '../scene/coverflowItems.ts';
import { albumRunsOf, type AlbumRun } from './albumRuns.ts';
import { hueOfText, type CaseEntry, type CasePage } from './JewelCase.tsx';
import type { PrintAlbum } from './print/printBack.ts';
import { listedItems, useAlbumLookup } from './queueAlbums.ts';
import { identitiesOf } from './rekey.ts';

const titleOf = (run: AlbumRun) => run.track?.album || run.track?.title || '';
const bylineOf = (run: AlbumRun) => run.track?.albumArtist || run.track?.artist || '';

/** 书脊与封底上印刷的专辑信息。`listed` 是要列出的曲目，见 `listedItems` */
function printAlbumOf(run: AlbumRun, listed: readonly CoverflowItem[]): PrintAlbum {
  return {
    title: titleOf(run),
    artist: bylineOf(run),
    tracks: listed.map((item) => ({
      title: item.track?.title ?? '',
      length: durationText(item.track?.duration ?? 0),
    })),
  };
}

/** 展开后的曲目表，行的键与条目的键相同 */
function pageOf(run: AlbumRun, listed: readonly CoverflowItem[]): CasePage {
  return {
    title: titleOf(run),
    byline: bylineOf(run),
    rows: listed.map((item) => ({
      key: item.key,
      title: item.track?.title ?? '',
      length: durationText(item.track?.duration ?? 0),
      current: item.kind === 'current',
    })),
    duration: listed.reduce((sum, item) => sum + (item.track?.duration ?? 0), 0),
  };
}

export interface QueueEntries {
  readonly entries: CaseEntry[];
  /** 曲目表中不在队列里的曲目，按行的键查找 */
  readonly extras: ReadonlyMap<string, PlayedItem>;
}

/**
 * 队列状态的条目，每首曲目一只盒子。书脊、封底与曲目表使用盒子所在段（见 `AlbumRun`）的信息，同一段的盒子共用一份。
 * 整张专辑读取完成之前，封底与曲目表只列出该段内的曲目。在线曲目由 QueueWindow 按浏览位置补取展示信息
 */
export function useQueueEntries(items: readonly CoverflowItem[]): QueueEntries {
  const t = useAtomValueRawSync(translateAtom);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const albumTracks = useAlbumLookup();
  return useMemo(() => {
    const ids = identitiesOf(items);
    const entries: CaseEntry[] = [];
    const extras = new Map<string, PlayedItem>();
    const boxes = new Set(items.map((item) => item.key));
    // 各段按条目顺序首尾相接，依次遍历即可保持条目顺序
    for (const run of albumRunsOf(items)) {
      const listed = listedItems(run, items, run.track && albumTracks(run.track));
      for (const item of listed) {
        if (item.kind === 'played' && !boxes.has(item.key)) extras.set(item.key, item);
      }
      const album = printAlbumOf(run, listed);
      const page = pageOf(run, listed);
      const source = coverPathOf(run.track);
      const file =
        run.track && trackOrigin(run.track.path) === 'file' ? run.track.absolutePath : '';
      for (let index = run.first; index < run.first + run.count; index++) {
        const item = items[index];
        if (!item) continue;
        const path = coverPathOf(item.track);
        const current = item.kind === 'current';
        const title = item.track ? displayOf(item.track, online, t).title : '';
        entries.push({
          key: item.key,
          id: ids[index] ?? item.key,
          current,
          cover: path ? { path, share: (item.track && trackAlbumKeyOf(item.track)) ?? '' } : null,
          hue: hueOfText(item.track?.album || trackKeyOf(item.track) || item.key),
          album,
          page,
          source,
          file,
          motion: current ? trackKeyOf(item.track) : null,
          label: title,
          info: {
            title,
            detail: [item.track?.artist, item.track?.album].filter(Boolean).join(' - '),
          },
        });
      }
    }
    return { entries, extras };
  }, [items, online, t, albumTracks]);
}
