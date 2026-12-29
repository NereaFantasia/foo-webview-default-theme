import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LocalMusicFile } from '../../../../src/server/localFiles.ts';
import type { MusicQuality } from '../../../../src/server/musicObjects.ts';
import {
  fileKey,
  type DownloadedFile,
  type DownloadedFiles,
} from '../../../../src/track/download/downloadedFiles.ts';
import { startLocalPlayback } from '../../../../src/track/download/localPlayback.ts';
import type { DownloadItem } from '../../../../src/track/download/records.ts';
import { parseSourceMark } from '../../../../src/track/download/tags.ts';
import { musicTrack } from '../../../fixtures/music.ts';

const file = (mark: string, path: string, quality: MusicQuality | null): DownloadedFile => ({
  track: { absolutePath: path } as LibraryTrack,
  ref: parseSourceMark(mark),
  quality,
  gain: false,
});
const library = (...list: readonly DownloadedFile[]): DownloadedFiles =>
  new Map(list.map((item) => [fileKey(item.track.absolutePath), item]));

function setup() {
  const store = createStore();
  const files = atom<DownloadedFiles | null>(null);
  const items = atom<readonly DownloadItem[]>([]);
  const backend = atom<string | null>(null);
  const playing = atom<string | null>(null);
  const send = vi.fn<(files: readonly LocalMusicFile[]) => Promise<void>>(async () => {});
  const service = startLocalPlayback(store, { files, items, backend, playing, send });
  onTestFinished(service.dispose);
  return {
    store,
    files,
    items,
    backend,
    playing,
    send,
    /** 最近一次送出的清单，写成「标记 路径 档位」 */
    last: () =>
      send.mock.lastCall?.[0].map(
        ({ ref, path, quality }) => `${ref.platform}:${ref.id} ${path} ${quality}`,
      ),
  };
}

describe('把已下载的文件登记到本地后端', () => {
  it('连上后送出，内容没变不重送，后端重新启动后重送', () => {
    const env = setup();
    env.store.set(env.files, library(file('wy:1', 'E:\\a.flac', 'flac')));
    expect(env.send).not.toHaveBeenCalled();
    env.store.set(env.backend, 'a');
    expect(env.last()).toEqual(['wy:1 E:\\a.flac flac']);
    env.store.set(env.files, library(file('wy:1', 'E:\\a.flac', 'flac')));
    env.store.set(env.playing, 'wy:9');
    expect(env.send).toHaveBeenCalledTimes(1);
    env.store.set(env.backend, 'b');
    expect(env.send).toHaveBeenCalledTimes(2);
  });

  it('没有下载过时不打扰后端；清单清空时送空的', () => {
    const env = setup();
    env.store.set(env.backend, 'a');
    expect(env.send).not.toHaveBeenCalled();
    env.store.set(env.files, library(file('wy:1', 'E:\\a.flac', 'flac')));
    env.store.set(env.files, library());
    expect(env.last()).toEqual([]);
  });

  it('正在播放的这一首换曲后才改', () => {
    const env = setup();
    env.store.set(env.backend, 'a');
    env.store.set(env.files, library(file('wy:1', 'E:\\1.mp3', '320k')));
    env.store.set(env.playing, 'wy:2');
    const both = library(file('wy:1', 'E:\\1.mp3', '320k'), file('wy:2', 'E:\\2.flac', 'flac'));
    env.store.set(env.files, both);
    expect(env.last()).toEqual(['wy:1 E:\\1.mp3 320k']);
    env.store.set(env.playing, 'wy:1');
    expect(env.last()).toEqual(['wy:1 E:\\1.mp3 320k', 'wy:2 E:\\2.flac flac']);
    env.store.set(env.files, library(file('wy:1', 'E:\\1.flac', 'flac')));
    expect(env.last()).toEqual(['wy:1 E:\\1.mp3 320k']);
    env.store.set(env.playing, null);
    expect(env.last()).toEqual(['wy:1 E:\\1.flac flac']);
  });

  it('同一首留音质最高的；不在媒体库里的取自下载记录；读不出音质与认不出来源的不送', () => {
    const env = setup();
    env.store.set(env.backend, 'a');
    env.store.set(env.items, [
      {
        id: 'wy:3',
        track: musicTrack('3'),
        status: 'done',
        path: 'D:\\3.mp3',
        quality: '320k',
        at: 0,
      },
      {
        id: 'wy:1',
        track: musicTrack('1'),
        status: 'done',
        path: 'E:\\1.MP3',
        quality: 'flac',
        at: 0,
      },
    ]);
    env.store.set(
      env.files,
      library(
        file('wy:1', 'E:\\1.mp3', '320k'),
        file('wy:1', 'E:\\1.flac', 'flac'),
        file('wy:2', 'E:\\2.flac', null),
        file('nope', 'E:\\4.flac', 'flac'),
        file('wy:5', 'E:\\5.opus', '128k'),
        // B 站只有一档有损，不按比特率分档
        file('bl:BV1', 'E:\\6.m4a', '128k'),
      ),
    );
    expect(env.last()).toEqual([
      'wy:1 E:\\1.flac flac',
      'bl:BV1 E:\\6.m4a 320k',
      'wy:3 D:\\3.mp3 320k',
    ]);
  });

  it('没送成时下次变化再送', async () => {
    const env = setup();
    env.send.mockRejectedValueOnce(new Error('没连上'));
    env.store.set(env.files, library(file('wy:1', 'E:\\a.flac', 'flac')));
    env.store.set(env.backend, 'a');
    await vi.waitFor(() => {
      env.store.set(env.playing, `wy:${Math.random()}`);
      expect(env.send).toHaveBeenCalledTimes(2);
    });
  });
});
