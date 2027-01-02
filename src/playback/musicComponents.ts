import { atom, type Atom } from 'jotai/vanilla';
import type { MessageKey } from '../i18n/en.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type {
  ModuleRoots,
  MusicComponentEntry,
  NcmComponentState,
} from '../server/ncmComponent.ts';
import { MusicClientError, type MusicClient, type MusicClientFailureCode } from './musicClient.ts';
import type { MusicStatusService } from './musicStatus.ts';

/** 界面认得的包与它们的名称，按列出的先后排；后端列出的其他包不显示。`beats` 不提供在线音乐，给智能过渡找拍 */
export const MODULE_NAMES = {
  ncm: 'online.componentNcm',
  qq: 'online.componentQq',
  kugou: 'online.componentKugou',
  bilibili: 'online.componentBilibili',
  apple: 'online.componentApple',
  lxserver: 'online.componentLx',
  beats: 'online.componentBeats',
} as const satisfies Readonly<Record<string, MessageKey>>;
export type MusicModule = keyof typeof MODULE_NAMES;
export const MUSIC_MODULES = Object.keys(MODULE_NAMES) as MusicModule[];

export type MusicComponentsState =
  | { readonly status: 'unknown' }
  /** 读不到安装状态：多是后端没连上，或后端没有这项能力 */
  | { readonly status: 'failed'; readonly failure: MusicClientFailureCode }
  | { readonly status: 'ready'; readonly components: readonly MusicComponentEntry[] };

export interface MusicComponentsService {
  readonly state: Atom<MusicComponentsState>;
  /** 重读安装状态；之前发出、还没答的读作废 */
  refresh(): void;
  /** 开始下载并安装一个来源包；后端已在装时不重复下载 */
  install(name: string): Promise<void>;
  dispose(): void;
}

/** 下载与安装途中隔多久问一次进度，毫秒 */
const PROGRESS_MS = 500;

const running = (state: NcmComponentState | null) =>
  state?.phase === 'downloading' || state?.phase === 'installing';
const busy = (components: readonly MusicComponentEntry[]) =>
  components.some((item) => running(item) || running(item.update));

/**
 * 各来源包的安装状态，整页一份：首页、搜索、设置与新人引导共用
 * 后端答下载或安装中时隔 `PROGRESS_MS` 再问，直到装好、失败或释放。不随界面卸载停下：发起安装的界面关掉后
 * 照样跟到结束，再重读在线音乐状态，在线入口随之出现
 *
 * 更新器取到根清单、后端也连上之后，把清单交给后端，模块目录随之更新；更新方式是自动时接着下载
 * 已装模块的新版本，没装的不下载。换回正式版的模块不看更新方式，主题换回时才下载
 */
export function startMusicComponents(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'components' | 'install' | 'moduleCatalog'>;
    readonly status: Pick<MusicStatusService, 'refresh' | 'state'>;
    readonly updates: {
      /** 更新器验过签的清单；还没检查或正在检查时为 null */
      readonly roots: Atom<ModuleRoots | null>;
      /** 更新方式是自动 */
      readonly auto: Atom<boolean>;
      /** 主题已换回或正在换回正式版，模块跟着换回 */
      readonly revert: Atom<boolean>;
    };
  },
): MusicComponentsService {
  const { client, status, updates } = deps;
  const state = atom<MusicComponentsState>({ status: 'unknown' });
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 有安装还没跟到结束。中途读失败不清，下次读到时补上那一次重读
  let working = false;

  /** 只有最后一轮的答复算数，免得晚到的旧状态盖掉进度 */
  async function ask(name: string | null): Promise<void> {
    if (signal.aborted) return;
    const mine = ++latest;
    clearTimeout(timer);
    if (name !== null) working = true;
    try {
      if (name !== null) await client.install(name, { signal });
      const components = await client.components({ signal });
      if (mine !== latest || signal.aborted) return;
      store.set(state, { status: 'ready', components });
      if (busy(components)) {
        working = true;
        timer = setTimeout(refresh, PROGRESS_MS);
      } else if (working) {
        working = false;
        status.refresh();
      }
    } catch (error) {
      if (mine !== latest || signal.aborted) return;
      store.set(state, {
        status: 'failed',
        failure: error instanceof MusicClientError ? error.code : 'backend-unavailable',
      });
    }
  }

  function refresh() {
    void ask(null);
  }

  /** 已交出的清单。后端没答上时清空，等连接状态或清单再变时重交；后端拒收的不重交 */
  let given: ModuleRoots | null = null;
  async function offer(): Promise<void> {
    const roots = store.get(updates.roots);
    if (roots === null || store.get(status.state).status !== 'ready') return;
    if (roots.root === given?.root && roots.nightly === given.nightly) return;
    given = roots;
    try {
      await client.moduleCatalog(roots, { signal });
    } catch (error) {
      const rejected = error instanceof MusicClientError && error.code === 'invalid-request';
      if (!rejected && given === roots) given = null;
      return;
    }
    await ask(null);
    await download();
  }
  async function download(): Promise<void> {
    const current = store.get(state);
    if (current.status !== 'ready') return;
    for (const { name, update, revert } of current.components)
      if (update?.phase === 'missing' && update.failure === null)
        if (store.get(revert ? updates.revert : updates.auto)) await ask(name);
  }
  const offs = [
    ...[updates.roots, status.state].map((source) => store.sub(source, () => void offer())),
    store.sub(updates.revert, () => void download()),
  ];
  void offer();

  return {
    state,
    refresh,
    install: ask,
    dispose() {
      for (const off of offs) off();
      lifetime.abort();
      clearTimeout(timer);
    },
  };
}

export const musicComponentsKey = serviceKey<MusicComponentsService>('musicComponents');
