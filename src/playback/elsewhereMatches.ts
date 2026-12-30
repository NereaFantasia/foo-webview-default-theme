import type { BackendConnection } from '../server/backendConnection.ts';
import {
  readMusicMatch,
  type MusicMatchRequest,
  type MusicMatchWrite,
} from '../server/musicMatch.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import { readMusicReply } from '../server/musicProtocol.ts';

/** 发行后这么多天内算新发行 */
const RECENT_DAYS = 30;

/** 要核对的一项 */
export interface MatchAsked extends MusicMatchRequest {
  /** 这一项的发行日期 `YYYY-MM-DD` */
  readonly releaseDate?: string | null;
  /** 不用存着的结论，重新找 */
  readonly fresh?: boolean;
  /** 线索不全，找不到时不能断定那里没有 */
  readonly partial?: boolean;
}

/** 找一项在别的平台上的那份的办法 */
export interface MatchLookup<T> {
  /** 按存着的 ID 取，已下架时答 null */
  open(ref: MusicRef): Promise<T | null>;
  /** 到那个平台上找，没有时答 null，没能查完时拒绝 */
  look(): Promise<T | null>;
  refOf(found: T): MusicRef;
}

/** 跨平台核对的结论，存在本地服务里 */
export interface ElsewhereMatches {
  /** 有存着的结论就用，取不到那一项或没有结论时重新找，并存下结果 */
  recall<T>(asked: MatchAsked, lookup: MatchLookup<T>): Promise<T | null>;
}

const isRecent = (date: string | null | undefined) =>
  !!date && Date.now() - Date.parse(date) < RECENT_DAYS * 86_400_000;

/** 读写结论失败时当没有存过，照常去找 */
export function startElsewhereMatches({
  request,
}: Pick<BackendConnection, 'request'>): ElsewhereMatches {
  async function saved(input: MusicMatchRequest): Promise<string | null | undefined> {
    try {
      const reply = readMusicReply(await request('/music/match', input), readMusicMatch);
      return reply?.success && reply.data.known ? reply.data.id : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    async recall({ kind, ref: { platform: from, id }, platform, ...asked }, lookup) {
      const input = { kind, ref: { platform: from, id }, platform };
      const known = asked.fresh ? undefined : await saved(input);
      if (known === null) return null;
      const kept = known && (await lookup.open({ platform, id: known }).catch(() => null));
      if (kept) return kept;
      const found = await lookup.look();
      if (found !== null || !asked.partial) {
        const write: MusicMatchWrite = {
          ...input,
          id: found === null ? null : lookup.refOf(found).id,
          recent: isRecent(asked.releaseDate),
        };
        void request('/music/match-save', write).catch(() => {});
      }
      return found;
    },
  };
}
