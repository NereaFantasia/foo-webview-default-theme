import { MusicError } from './musicError.ts';
import type { MusicPlatform, MusicTrack } from './musicObjects.ts';
import { MUSIC_DAILY_ID, type MusicListRequest, type MusicListResult } from './musicProtocol.ts';

/** 来源包答每日推荐的列表：它在平台上没有对象，一页给完。页面按界面语言写名字，不用这里的标题 */
export async function dailyList(
  platform: MusicPlatform,
  input: MusicListRequest,
  load: () => Promise<readonly MusicTrack[]>,
): Promise<MusicListResult> {
  if (input.ref.platform !== platform || input.ref.id !== MUSIC_DAILY_ID || input.cursor !== null)
    throw new MusicError('invalid-request');
  const items = await load();
  return {
    items,
    nextCursor: null,
    total: items.length,
    discardedCount: 0,
    owner: {
      ref: input.ref,
      title: '每日推荐',
      cover: items[0]?.artwork ?? null,
      trackCount: items.length,
      kind: 'playlist',
      description: null,
      playCount: null,
      updateNote: null,
    },
  };
}
