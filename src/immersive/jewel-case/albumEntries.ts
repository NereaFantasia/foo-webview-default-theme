import { atom, type Atom } from 'jotai/vanilla';
import {
  albumArtistOf,
  albumKeyOf,
  albumYearOf,
  builtinAlbumKeyOf,
  type Album,
} from '../../host/libraryContract.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { durationText } from '../../table/cellText.ts';
import { trackDisplayTitle } from '../../track/trackDisplayTitle.ts';
import type { AlbumShelfSource } from './albumShelf.ts';
import { hueOfText, type CaseEntry } from './JewelCase.tsx';

/** 专辑对应的盒子的键 */
export const albumEntryKey = (album: Album): string => `album:${albumKeyOf(album)}`;

/** 曲目表中一行的键，由盒子的键、`#` 与行号组成 */
export const albumRowKey = (entry: string, index: number): string => `${entry}#${index}`;

/** 从曲目表的行键解析所属的盒子与行号，不是行键时为 null。专辑键可能包含 `#`，因此以末尾的数字为行号 */
export function albumRowOf(key: string): { readonly entry: string; readonly index: number } | null {
  const [, entry, index] = /^(.+)#(\d+)$/.exec(key) ?? [];
  return entry === undefined || index === undefined ? null : { entry, index: Number(index) };
}

/** 读取封面、封底与碟面图所用的曲目，取专辑的第一首。优先使用句柄，没有时使用路径，与队列曲目的规则相同 */
const firstTrackOf = (album: Album) => album.handles?.[0] || album.firstTrackPath;

/**
 * 专辑状态的条目，每张专辑一只盒子，顺序与专辑清单相同。书脊、封底与曲目表使用整张专辑的信息，曲目按碟号、曲号排列。
 * 整库曲目读取完成之前，封底与曲目表不列出曲目
 */
export function albumEntriesAtom(
  shelf: Pick<AlbumShelfSource, 'albums' | 'playing' | 'tracks'>,
): Atom<CaseEntry[]> {
  return atom((get) => {
    const t = get(translateAtom);
    const plural = get(pluralAtom);
    const playing = get(shelf.playing);
    const byAlbum = get(shelf.tracks);
    const current = get(currentTrackAtom);
    const currentKey = current ? trackKeyOf(current) : null;
    const { albums, sections } = get(shelf.albums);
    return albums.map((album, at): CaseEntry => {
      const albumKey = albumKeyOf(album);
      const key = albumEntryKey(album);
      const artist = albumArtistOf(album);
      const year = albumYearOf(album);
      const tracks = byAlbum.get(albumKey) ?? [];
      const listed = tracks.map((track, index) => ({
        key: albumRowKey(key, index),
        title: trackDisplayTitle(track),
        length: durationText(track.duration),
        current: trackKeyOf(track) === currentKey,
      }));
      const count = album.trackCount;
      const countKey = plural(count, 'immersive.jewelCase.tracksOne', 'immersive.jewelCase.tracks');
      const tracksText = t(countKey, { count });
      const first = firstTrackOf(album);
      const isCurrent = albumKey === playing;
      return {
        key,
        id: key,
        current: isCurrent,
        cover: first ? { path: first, share: builtinAlbumKeyOf(album) } : null,
        hue: hueOfText(album.name),
        album: {
          title: album.name,
          artist,
          ...(year ? { year } : {}),
          tracks: listed.map(({ title, length }) => ({ title, length })),
        },
        page: {
          title: album.name,
          byline: artist,
          rows: listed,
          duration: tracks.reduce((sum, track) => sum + track.duration, 0),
        },
        source: first,
        file:
          trackOrigin(album.firstTrackPath) === 'file' ? (album.firstTrackAbsolutePath ?? '') : '',
        motion: isCurrent ? currentKey : null,
        label: artist
          ? t('immersive.coverflow.albumOption', { album: album.name, artist })
          : album.name,
        info: { title: album.name, detail: [artist, year, tracksText].filter(Boolean).join(' - ') },
        section: sections[at] ?? '',
      };
    });
  });
}
