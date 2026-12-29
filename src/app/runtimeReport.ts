import { fb } from 'foo-webview-sdk/bridge';
import { pathForm } from '../covers/coverDiagnosis.ts';
import { scrub } from '../diagnostics/eventLog.ts';
import { settle } from '../host/hostCall.ts';
import type { Store } from '../kit/store.ts';
import { albumsAtom } from '../library/albums.ts';
import { libraryRootsAtom } from '../library/albums/libraryRoots.ts';
import type { BackendConnection } from '../server/backendConnection.ts';
import {
  BACKEND_DIAGNOSTICS_PATH,
  readBackendDiagnostics,
  type BackendDiagnostics,
} from '../server/backendProtocol.ts';
import type { RuntimeReportSources } from '../settings/about.ts';

/**
 * fb2k 高级首选项「显示 > 专辑封面 > 内嵌与外部」的三个单选项。宿主写单选时不清同组的其他项，读出来可能
 * 不止一项为真，所以逐项写出为真的
 */
const ART_PREFERENCES = [
  ['larger', '{E7E2D6D3-A70A-4A43-9C68-5155CD0281C8}'],
  ['external', '{275DA507-69D7-4816-B4C8-3E467E98CAB1}'],
  ['embedded', '{A7747613-4848-4C5D-946C-D6B609AEE97F}'],
] as const;
/** 同一分支下的「最大外部封面大小 (MB)」 */
const ART_MAX_SIZE = '{DEA42069-3C7F-417B-9DBA-35E23382F8E6}';
/** 复制时等后端多久，毫秒；没连上时不让按钮一直转 */
const BACKEND_TIMEOUT_MS = 2000;

export interface RuntimeReportFace {
  config: Pick<typeof fb.config, 'getAdvancedConfigValue'>;
}

/** 库根的形态与是否在系统盘上；不写盘符与目录名 */
function rootForm(absolutePath: string, systemDrive: string | null): string {
  if (absolutePath.startsWith('\\\\')) return 'unc';
  const drive = /^([a-z]:)[\\/]/i.exec(absolutePath)?.[1];
  if (!drive) return 'other';
  const system = systemDrive
    ? drive.toLowerCase() === systemDrive.toLowerCase()
      ? 'yes'
      : 'no'
    : 'unknown';
  return `drive(system:${system})`;
}

function libraryLine(store: Store, systemDrive: string | null): string {
  const { albums, total, truncated } = store.get(albumsAtom);
  const { roots, enabled, loaded } = store.get(libraryRootsAtom);
  const forms = new Map<string, number>();
  for (const album of albums) {
    const form = pathForm({
      path: album.firstTrackPath,
      absolutePath: album.firstTrackAbsolutePath ?? '',
    });
    forms.set(form, (forms.get(form) ?? 0) + 1);
  }
  const tracks = albums.reduce((sum, album) => sum + album.trackCount, 0);
  const formText = [...forms].map(([form, count]) => `${form}:${String(count)}`).join(',');
  const rootText = loaded
    ? roots.map((root) => rootForm(root.absolutePath, systemDrive)).join(',') || 'none'
    : 'unknown';
  return [
    `[library] enabled=${enabled ? 'yes' : 'no'}`,
    `albums=${String(albums.length)}${truncated ? `/${String(total)}` : ''}`,
    `tracks=${String(tracks)}`,
    `firstTrack=${formText || 'none'}`,
    `roots=${rootText}`,
  ].join(' ');
}

async function albumArtLine(host: RuntimeReportFace): Promise<string> {
  const read = async (guid: string) => {
    const answer = await settle(() => host.config.getAdvancedConfigValue(guid));
    return answer && answer.success !== false ? answer.value : null;
  };
  const [larger, external, embedded, maxSize] = await Promise.all(
    [...ART_PREFERENCES.map(([, guid]) => guid), ART_MAX_SIZE].map(read),
  );
  const chosen = [larger, external, embedded];
  const prefer = ART_PREFERENCES.filter((_, at) => chosen[at] === true).map(([name]) => name);
  const max = typeof maxSize === 'number' ? String(maxSize) : 'unknown';
  return `[fb2k albumArt] prefer=${prefer.join(',') || 'unknown'} maxExternalMB=${max}`;
}

/** 运行日志报告里的媒体库、fb2k 封面设置与后端输出几行 */
export function createRuntimeReport(
  store: Store,
  backend: Pick<BackendConnection, 'request'>,
  host: RuntimeReportFace = fb,
): RuntimeReportSources {
  async function backendState(): Promise<BackendDiagnostics | null> {
    try {
      const value = await backend.request(
        BACKEND_DIAGNOSTICS_PATH,
        {},
        {
          timeoutMs: BACKEND_TIMEOUT_MS,
        },
      );
      return readBackendDiagnostics(value);
    } catch {
      return null;
    }
  }

  return {
    async sections() {
      const [state, art] = await Promise.all([backendState(), albumArtLine(host)]);
      const log = state
        ? [`[backend log] ${String(state.lines.length)} lines`, ...state.lines.map(scrub)]
        : ['[backend log] unavailable'];
      return [libraryLine(store, state?.systemDrive ?? null), art, ...log];
    },
  };
}
