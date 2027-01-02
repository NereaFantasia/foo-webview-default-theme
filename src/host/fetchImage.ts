import { fb } from 'foo-webview-sdk/bridge';
import { base64Of } from '../kit/base64.ts';
import { settle } from './hostCall.ts';

/** 转成数据地址的图片最大多少字节，与宿主给托盘菜单自动填的封面同一上限 */
const DATA_URL_MAX = 256 * 1024;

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

/** 取回图片，转成数据地址，画它时不再联网。取不到、内容为空或超过上限时答空串 */
export async function fetchImageData(url: string): Promise<string> {
  try {
    const response = await fetchImage(url);
    if (!response.ok) return '';
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > DATA_URL_MAX) return '';
    // 浏览器按内容认图片的格式，这里写哪一种都能画
    return `data:image/jpeg;base64,${base64Of(bytes)}`;
  } catch {
    return '';
  }
}
