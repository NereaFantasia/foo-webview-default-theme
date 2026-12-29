import { serviceKey } from '../kit/serviceKey.ts';
import type { BackendConnection } from './backendConnection.ts';
import { readSavedTrackDetails, type SavedTrackDetails } from './musicFacts.ts';
import { isRecord, type MusicRef } from './musicObjects.ts';

export const DOWNLOAD_DETAILS_ACTIONS = ['get', 'put'] as const;
export type DownloadDetailsAction = (typeof DOWNLOAD_DETAILS_ACTIONS)[number];

/** 单条附带资料请求体上限：覆盖长曲节拍时间线与完整制作名单 */
export const DOWNLOAD_DETAILS_BODY_LIMIT = 512 * 1024;

const REQUEST_TIMEOUT_MS = 5000;

export function readDownloadDetailsGet(
  value: unknown,
): { readonly details: SavedTrackDetails | null } | null {
  if (!isRecord(value) || !('details' in value)) return null;
  if (value.details === null) return { details: null };
  const details = readSavedTrackDetails(value.details);
  return details ? { details } : null;
}

/** 已下载曲目的永久附带资料（按 `ONLINE_SOURCE` 索引）。各方法在本地服务不可用或应答无效时拒绝 */
export interface DownloadDetailsClient {
  /** 没存过答 null */
  get(ref: MusicRef, signal?: AbortSignal): Promise<SavedTrackDetails | null>;
  put(ref: MusicRef, details: SavedTrackDetails, signal?: AbortSignal): Promise<void>;
}

export const downloadDetailsKey = serviceKey<DownloadDetailsClient>('downloadDetails');

export function startDownloadDetails(
  backend: Pick<BackendConnection, 'request'>,
): DownloadDetailsClient {
  const send = (action: DownloadDetailsAction, body: unknown, signal?: AbortSignal) =>
    backend.request(`/download-details/${action}`, body, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      signal,
    });
  return {
    async get(ref, signal) {
      const reply = readDownloadDetailsGet(await send('get', { ref: { ...ref } }, signal));
      if (!reply) throw new Error('已下载曲目附带资料的应答无效');
      return reply.details;
    },
    async put(ref, details, signal) {
      await send('put', { ref: { ...ref }, details }, signal);
    },
  };
}
