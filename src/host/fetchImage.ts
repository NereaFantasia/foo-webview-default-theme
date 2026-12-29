import { fb } from 'foo-webview-sdk/bridge';
import { settle } from './hostCall.ts';

/**
 * 取回图片，供读取像素
 *
 * 图床不答 CORS 许可时（如 QQ 音乐）`fetch` 会失败，此时改由宿主请求，不受跨域限制。
 * 宿主不放行本机与内网地址，只对 https 地址这样做。宿主也取不到时抛出 `fetch` 的错误
 */
export async function fetchImage(url: string, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { signal });
  } catch (error) {
    if (signal?.aborted || !url.startsWith('https:')) throw error;
    const answer = await settle(() =>
      fb.http.request(url, { responseType: 'arraybuffer', signal }),
    );
    signal?.throwIfAborted();
    if (answer?.status !== 200 || !answer.body) throw error;
    return new Response(answer.body);
  }
}
