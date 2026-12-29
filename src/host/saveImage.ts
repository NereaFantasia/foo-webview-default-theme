import { dialog, file } from 'foo-webview-sdk/bridge';
import { settle } from './hostCall.ts';

/**
 * 弹出保存对话框，把 PNG 写到选中的位置。写完返回 true，取消返回 null，编码或写入失败返回 false。
 * `name` 是缺省文件名，不含扩展名，Windows 文件名里不能有的字符换成下划线。宿主对 `dialog.saveFile`
 * 选中的文件放行写入，系统盘上白名单之外的位置也能写
 */
export async function savePng(
  png: Promise<Blob>,
  text: { readonly name: string; readonly title: string; readonly filter: string },
): Promise<boolean | null> {
  const bytes = png
    .then(async (blob) => new Uint8Array(await blob.arrayBuffer()))
    .catch(() => null);
  const answer = await settle(() =>
    dialog.saveFile({
      title: text.title,
      defaultName: `${text.name.replace(/[\\/:*?"<>|]/g, '_').trim()}.png`,
      filters: [{ name: text.filter, extensions: ['png'] }],
    }),
  );
  if (!answer || answer.success === false) return false;
  if (answer.canceled) return null;
  const data = await bytes;
  if (!data) return false;
  const written = await settle(() => file.writeBinary(answer.filePath, data));
  return Boolean(written && written.success !== false);
}

/** canvas 的内容编码成 PNG */
export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('empty image'))), 'image/png');
  });
}
