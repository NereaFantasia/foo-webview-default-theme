import { MUSIC_FAILURE_CODES, type MusicFailureCode } from './musicProtocol.ts';
import { CHECK_FAILURE_HEADER, readOnlineAddress } from './onlineAddress.ts';

/**
 * 通知本地后端保留整首供重复读取，传 `open` 时只提前打开来源包的文件。
 * 宿主只对原地址缓存技术信息，换了地址解码接口答 `NO_INFO`
 *
 * HEAD 请求立刻应答，下载在后端后台进行，重复通知无害。通知不到（后端旧、已退出）只是退回逐次下载，
 * 不当失败；不是在线曲目的占位地址时什么也不做
 */
export type HoldTrack = (path: string, signal?: AbortSignal, mode?: 'open') => Promise<void>;

export const holdOnlineTrack: HoldTrack = async (path, signal, mode) => {
  if (!readOnlineAddress(path)) return;
  try {
    await fetch(`${path}&hold=${mode ?? '1'}`, { method: 'HEAD', mode: 'no-cors', signal });
  } catch {
    // 退回逐次下载
  }
};

/** 后端取地址与打开上游各有时限，超过这么久仍没答复时按超时处理，毫秒 */
const CHECK_LIMIT_MS = 20_000;

/**
 * 起播前请后端打开一次，打不开时答失败码。打开的结果由后端保留，随后的播放直接沿用。
 * 能打开、不是在线地址、联系不上后端或 `signal` 中止时答 null
 */
export async function checkOnlineTrack(
  path: string,
  signal?: AbortSignal,
): Promise<MusicFailureCode | null> {
  if (!readOnlineAddress(path)) return null;
  const limit = AbortSignal.timeout(CHECK_LIMIT_MS);
  try {
    const answer = await fetch(`${path}&hold=check`, {
      method: 'HEAD',
      signal: signal ? AbortSignal.any([limit, signal]) : limit,
    });
    if (answer.ok) return null;
    const code = answer.headers.get(CHECK_FAILURE_HEADER);
    return MUSIC_FAILURE_CODES.find((item) => item === code) ?? null;
  } catch {
    return limit.aborted ? 'timeout' : null;
  }
}
