import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';
import { trackAbilities, trackOrigin } from '../host/trackOrigin.ts';

/** 诊断的对象：一首曲目，或一张专辑的首曲 */
export interface DiagnosisSubject {
  /** fb2k 存的路径：`file://`、便携版的 `file-relative://`、压缩包、在线地址等，不带子曲目后缀 */
  readonly path: string;
  /** 本地物理路径；`artwork.getForTrack` 不收便携相对路径，文件夹图片也按它所在的目录列 */
  readonly absolutePath: string;
}

export interface CoverDiagnosisFace {
  artwork: Pick<
    typeof fb.artwork,
    'getFb2kUrlByPath' | 'getForTrack' | 'getAvailableArtwork' | 'getFolderImages'
  >;
}

/** 发请求的函数，签名同 `fetch` */
export type DiagnosisRequest = (url: string, init: RequestInit) => Promise<Response>;

/** 探测 `fb2k://` 时要的档位，与封面墙的常见档位同量级 */
const PROBE_SIZE = 300;
/** 每个目录最多列几张图 */
const IMAGE_LIMIT = 10;
/** 原样写出的图片文件名主干；其余换成 `<image>`，因为 `%album%.*` 这类模版会让文件名带上专辑名 */
const COMMON_NAME = /^(?:cover|folder|front|back|album|albumart|disc|cd|artwork)$/i;

/**
 * 路径形态：`portable`（便携相对路径）、`drive`（盘符）、`unc`（网络共享），或 `container`、`online`、
 * `stream` 这类不是本地普通文件的来源
 */
export function pathForm({ path, absolutePath }: DiagnosisSubject): string {
  if (/^file-relative:\/\//i.test(path)) return 'portable';
  const origin = trackOrigin(path);
  if (origin !== 'file') return origin;
  if (absolutePath.startsWith('\\\\')) return 'unc';
  return /^[a-z]:[\\/]/i.test(absolutePath) ? 'drive' : 'other';
}

function extensionOf(path: string): string {
  return /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
}

function directoryOf(path: string): string {
  const slash = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  if (slash <= 0) return '';
  const directory = path.slice(0, slash);
  // `K:` 是盘符上的当前目录，补上分隔符才指盘符根
  return /^[a-z]:$/i.test(directory) ? `${directory}\\` : directory;
}

function imageName(name: string): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return COMMON_NAME.test(stem) ? name : `<image>${dot > 0 ? name.slice(dot).toLowerCase() : ''}`;
}

/** 失败信封的错误码；调用被拒绝（超时、断开）时 `settle` 答 null */
function failureOf(answer: { success: false; code?: string } | null): string {
  return answer ? (answer.code ?? 'failed') : 'unreachable';
}

async function statusOf(url: string, request: DiagnosisRequest): Promise<string> {
  try {
    const response = await request(url, { cache: 'no-store' });
    response.body?.cancel().catch(() => {});
    return String(response.status);
  } catch {
    return 'unreachable';
  }
}

async function fb2kStatus(
  path: string,
  host: CoverDiagnosisFace,
  request: DiagnosisRequest,
): Promise<string> {
  const answer = await settle(() =>
    host.artwork.getFb2kUrlByPath(path, 'front', { maxSize: PROBE_SIZE }),
  );
  if (!answer || answer.success === false) return failureOf(answer);
  return answer.dataUrl ? statusOf(answer.dataUrl, request) : 'no url';
}

async function folderText(directory: string, host: CoverDiagnosisFace): Promise<string> {
  if (!directory) return 'none';
  const answer = await settle(() => host.artwork.getFolderImages(directory));
  if (!answer || answer.success === false) return failureOf(answer);
  if (answer.images.length === 0) return 'none';
  const shown = answer.images
    .slice(0, IMAGE_LIMIT)
    .map((image) => `${imageName(image.name)} ${String(image.size)}`);
  const more = answer.images.length - IMAGE_LIMIT;
  return more > 0 ? `${shown.join(', ')}, +${String(more)}` : shown.join(', ');
}

/**
 * 一首曲目的封面诊断：路径形态，两种路径各自请求 `fb2k://` 的状态码，`artwork.getForTrack` 能否取到正面
 * 封面，内嵌图片的类型，所在目录与上一级目录里的图片。不写目录名、曲名与专辑名。宿主不提供封面的来源
 * （在线曲目）只写形态；压缩包与网络流不是本地文件，只问 `fb2k://`
 */
export async function diagnoseArtwork(
  subject: DiagnosisSubject,
  host: CoverDiagnosisFace = fb,
  request: DiagnosisRequest = (url, init) => fetch(url, init),
): Promise<string[]> {
  const ext = extensionOf(subject.absolutePath || subject.path);
  const lines = [`form: ${pathForm(subject)}${ext ? ` ext=.${ext}` : ''}`];
  if (!trackAbilities(subject.path).hostArtwork) return [...lines, 'artwork: not from host'];
  lines.push(`fb2k url (path): ${await fb2kStatus(subject.path, host, request)}`);
  if (trackOrigin(subject.path) !== 'file') return lines;
  const local = subject.absolutePath;
  if (local && local !== subject.path)
    lines.push(`fb2k url (absolute): ${await fb2kStatus(local, host, request)}`);
  if (!local) return [...lines, 'absolute path: none'];

  const picture = await settle(() => host.artwork.getForTrack(local, 'front'));
  lines.push(
    `getForTrack: ${
      !picture || picture.success === false
        ? failureOf(picture)
        : picture.available
          ? `${picture.mimeType ?? 'unknown'} ${String(picture.size ?? 0)} bytes`
          : 'none'
    }`,
  );
  const embedded = await settle(() => host.artwork.getAvailableArtwork(local));
  lines.push(
    `embedded: ${
      !embedded || embedded.success === false
        ? failureOf(embedded)
        : embedded.artworks.map((entry) => entry.type).join(', ') || 'none'
    }`,
  );
  const directory = directoryOf(local);
  lines.push(`folder: ${await folderText(directory, host)}`);
  lines.push(`parent folder: ${await folderText(directoryOf(directory), host)}`);
  return lines;
}

/** 曲目右键菜单「复制诊断信息」的文字 */
export async function trackDiagnosis(
  track: DiagnosisSubject & { readonly subsong: number },
  host: CoverDiagnosisFace = fb,
  request?: DiagnosisRequest,
): Promise<string> {
  const head = `[track]${track.subsong ? ` subsong=${String(track.subsong)}` : ''}`;
  return [head, ...(await diagnoseArtwork(track, host, request))].join('\n');
}
