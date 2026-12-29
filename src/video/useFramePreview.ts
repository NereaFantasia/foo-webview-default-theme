import { KeyframePreview } from 'foo-webview-sdk/bridge';
import { useEffect, useState } from 'react';
import { shotAt, type ShotTile } from '../playback/VideoShot.tsx';
import { isMvTrack, type MusicRef } from '../server/musicObjects.ts';
import type { MusicVideoShots } from '../server/musicVideo.ts';
import { openOnlineFramePreview } from './onlineFramePreview.ts';
import type { VideoState } from './videoService.ts';

/**
 * 进度条预览里的一帧：本地视频和 Apple MV 是一张图，`url` 是对象地址，缓存丢弃它或预览释放时作废，拿到就显示，不另存；
 * 提供缩略图的平台用拼图里的一格
 */
export type PreviewFrame = { readonly url: string } | { readonly tile: ShotTile };

/** 按时间取预览帧 */
export interface FramePreview {
  /** 在同一关键帧覆盖的时间内移动时，复用已发出的请求 */
  timeAt?(seconds: number): number;
  /** `seconds` 在容器的时间轴上；没有画面时答 null，被新的调用取代时以 AbortError 拒绝 */
  frameAt(seconds: number, signal: AbortSignal): Promise<PreviewFrame | null>;
}

/** 预览帧显示的宽度，CSS 像素 */
export const PREVIEW_FRAME_WIDTH = 160;
const previewWidth = () =>
  Math.round(PREVIEW_FRAME_WIDTH * Math.min(window.devicePixelRatio || 1, 2));

/**
 * 视频页进度条悬停时的预览帧。本地视频按关键帧解码，宿主或 WebCodecs 不支持这条视频轨时为 null。
 * 视频页不在前台或换了文件时释放。`video` 找正在显示的元素：它播放高于 1080 的画面时后台预取暂停。
 * Apple MV 复用播放文件的索引，其他在线视频由 `shots` 取平台拼图
 */
export function useFramePreview(
  state: VideoState,
  active: boolean,
  video: () => HTMLVideoElement | null,
  shots: (ref: MusicRef) => Promise<MusicVideoShots | null>,
): FramePreview | null {
  const ready = active && state.status === 'ready';
  const online = ready ? state.online : null;
  const path = ready && !online ? state.path : null;
  const indexed = online?.platform === 'am' && isMvTrack(online) ? state.path : null;
  const key = indexed ?? (online ? `${online.platform}:${online.id}` : path);
  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly preview: FramePreview;
  } | null>(null);
  const platform = online?.platform ?? null;
  const id = online?.id ?? null;
  useEffect(() => {
    if (!platform || !id || platform === 'am') return;
    let stale = false;
    shots({ platform, id }).then(
      (found) => {
        if (stale || !found) return;
        setLoaded({
          key: `${platform}:${id}`,
          preview: {
            frameAt: async (seconds) => {
              const tile = shotAt(found, seconds);
              return tile && { tile };
            },
          },
        });
      },
      // 取不到缩略图时只出时间与章节名
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [platform, id, shots]);
  useEffect(() => {
    if (!indexed) return;
    const controller = new AbortController();
    openOnlineFramePreview(indexed, previewWidth(), controller.signal).then(
      (preview) => {
        if (preview && !controller.signal.aborted) setLoaded({ key: indexed, preview });
      },
      // 不支持解码或取不到索引时，只显示目标时间
      () => {},
    );
    return () => {
      controller.abort();
      setLoaded((value) => (value?.key === indexed ? null : value));
    };
  }, [indexed]);
  useEffect(() => {
    if (!path) return;
    const decoder = new KeyframePreview(path, {
      width: previewWidth(),
      video: {
        get paused() {
          return video()?.paused ?? true;
        },
        get videoHeight() {
          return video()?.videoHeight ?? 0;
        },
      },
    });
    const preview: FramePreview = {
      frameAt: (seconds, signal) => decoder.frameAt(seconds, { signal }),
    };
    let disposed = false;
    decoder.ready.then(
      () => {
        if (disposed) return;
        decoder.prefetch();
        setLoaded({ key: path, preview });
      },
      // 宿主取不到关键帧或解不了这条视频轨：不出预览帧，进度条照常
      () => {},
    );
    return () => {
      disposed = true;
      decoder.dispose();
      setLoaded((value) => (value?.preview === preview ? null : value));
    };
  }, [path, video]);
  return loaded?.key === key ? loaded.preview : null;
}
