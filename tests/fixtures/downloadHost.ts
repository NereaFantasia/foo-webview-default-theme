import { installFakeHost } from './unitHost.ts';

export interface DownloadHostOptions {
  /** 已有文件上的标签，`metadata.read` 答它 */
  readonly tags?: Readonly<Record<string, string | string[]>>;
  /** 文件的时长，秒 */
  readonly seconds?: string;
  /** 已在下载位置的文件与它的来源标记 */
  readonly taken?: Readonly<Record<string, string>>;
}

/**
 * 下载用到的宿主应答：写标签后报告写完；模式按原文查 `values`，专辑艺人以写进去的标签为准；批量移动按 `move` 设的结果报告
 */
export function installDownloadHost(options: DownloadHostOptions = {}) {
  const host = installFakeHost();
  const taken = options.taken ?? {};
  const values: Record<string, string> = {
    '%album artist%': '周杰伦',
    '%title%': '晴天',
    '%length_seconds_fp%': options.seconds ?? '269.12',
    '$upper(%title%)': '晴天',
  };
  host.answer('metadata.write', (params) => {
    const path = String(params['path']);
    const [albumArtist] = Object(params['tags'])['ALBUM ARTIST'] ?? [];
    if (albumArtist) values['%album artist%'] = String(albumArtist);
    queueMicrotask(() =>
      host.emit('metadata:writeComplete', {
        operation: 'write',
        path,
        subsong: 0,
        code: 0,
        success: true,
        status: 'success',
      }),
    );
    return { success: true, path, note: '', dispatched: true };
  });
  host.answer('metadata.embedArtwork', (params) => ({
    success: true,
    path: String(params['path']),
    type: 'front',
  }));
  host.answer('titleformat.evalFields', (params) => {
    const path = String(params['path']);
    return {
      success: true,
      path,
      ...Object.fromEntries(
        Object.entries(Object(params['fields'])).map(([name, pattern]) => [
          name,
          pattern === '%online_source%' ? taken[path] : values[String(pattern)],
        ]),
      ),
    };
  });
  host.answer('file.exists', (params) => {
    const exists = String(params['path']) in taken;
    return { success: true, exists, isFile: exists, isDirectory: false };
  });
  host.answer('file.delete', () => ({ success: true }));
  host.answer('metadata.read', (params) => ({
    success: true,
    path: String(params['path']),
    tags: { ...options.tags },
    info: { duration: 0, bitrate: 0, sampleRate: 0, channels: 0, codec: '' },
  }));
  let moves = 0;
  const trash = (status: 'ok' | 'failed') =>
    host.answer('file.deleteAsync', () => {
      const operationId = `fileop_${(moves += 1)}`;
      host.emit('file:opProgress', {
        operationId,
        op: 'delete',
        done: 1,
        total: 1,
        results: [{ source: '', status, ...(status === 'failed' ? { reason: 'permission' } : {}) }],
      });
      return { success: true, operationId, totalCount: 1 };
    });
  trash('ok');
  host.answer('playlist.getAll', () => ({ success: true, playlists: [], count: 0 }));
  const move = (status: 'ok' | 'skipped' | 'failed', reason?: 'already-exists' | 'io-error') =>
    host.answer('file.moveAsync', () => {
      const operationId = `fileop_${(moves += 1)}`;
      // 事件先于回执到达时也要认得
      host.emit('file:opProgress', {
        operationId,
        op: 'move',
        done: 1,
        total: 1,
        results: [{ source: '', status, ...(reason ? { reason } : {}) }],
      });
      return { success: true, operationId, totalCount: 1 };
    });
  move('ok');
  return { host, values, move, trash };
}
