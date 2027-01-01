import type { LyricsPrefs } from '../lyricsPrefs.ts';
import { createAppleSource, type AppleLyricsAccess } from './appleLyrics.ts';
import { findAppleTrackIds } from './appleTrack.ts';
import type { LyricsHttpHost } from './lyricsHttp.ts';
import { createKugouSource } from './kugou.ts';
import { createLrclibSource } from './lrclib.ts';
import { createLrcmuxSource } from './lrcmux.ts';
import { createNeteaseSource } from './netease.ts';
import { createQqSource } from './qq.ts';
import { createTtmlDbSource } from './ttmlDb.ts';
import { searchOnline } from './lyricsSearch.ts';
import type { LyricsQuery, LyricsSource } from './lyricsSource.ts';

/** 同一实例复用 TTML 索引；创建本身不联网。没有给 `apple` 时不含 Apple Music，AMLL 也只按名字匹配 */
export function createLyricsSources(
  host: LyricsHttpHost,
  apple?: AppleLyricsAccess,
): LyricsSource[] {
  const identify =
    apple &&
    (async (query: LyricsQuery, signal?: AbortSignal) =>
      apple.allowed() ? findAppleTrackIds(apple.songs, query, signal) : []);
  return [
    createLrclibSource(host),
    createQqSource(host),
    createNeteaseSource(host),
    createKugouSource(host),
    createTtmlDbSource(host, identify),
    createLrcmuxSource(host),
    ...(apple ? [createAppleSource(apple)] : []),
  ];
}

export function createLyricsOnline(host: LyricsHttpHost, sources = createLyricsSources(host)) {
  return (query: LyricsQuery, prefs: LyricsPrefs, signal: AbortSignal) => {
    if (!prefs.enabled || signal.aborted) return Promise.resolve(null);
    const selected = (prefs.sources ?? []).flatMap((id) =>
      sources.filter((source) => source.id === id),
    );
    return searchOnline(query, selected, {
      mode: 'sequential',
      priority: prefs.order,
      translated: prefs.translated,
      minimum: 'high',
      signal,
    });
  };
}
