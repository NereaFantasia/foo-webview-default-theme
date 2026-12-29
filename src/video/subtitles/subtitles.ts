import { fb, type MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import { defineLocalPref, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import type { MusicVideoSubtitle } from '../../server/musicVideo.ts';
import {
  decodeSubtitle,
  languageScore,
  parseSubtitles,
  SUBTITLE_EXTENSIONS,
  subtitleFormatOf,
  subtitleLanguage,
  type SubtitleCue,
  type SubtitleFormat,
} from './subtitleParse.ts';
import { loadSubtitleStyle } from './subtitleStyle.ts';

export interface SubtitlesFace {
  readonly file: Pick<typeof fb.file, 'list' | 'read'>;
  readonly dialog: Pick<typeof fb.dialog, 'openFile'>;
  readonly media: Pick<typeof fb.media, 'readSubtitleTrack'>;
}

/** 字幕的来源：视频旁的字幕文件（同名的或手动加载的）、视频文件里的字幕轨、在线视频的详情 */
export type SubtitleOrigin = 'file' | 'embedded' | 'online';

/** 视频文件里的一条字幕轨 */
export interface EmbeddedTrack {
  /** 容器的轨道 id，向宿主读取时用 */
  readonly id: string;
  /** 在这个文件的字幕轨里排第几，从 1 起 */
  readonly number: number;
  /** 容器里的编码名，如 `S_TEXT/ASS`、`S_HDMV/PGS`、`tx3g` */
  readonly codec: string;
}

export interface SubtitleSource {
  /** 选择按它记：字幕文件是路径，内嵌轨是视频路径加轨道 id，在线字幕是视频的键加序号 */
  readonly path: string;
  /** 文件名、内嵌轨的轨道名或平台给的名字；内嵌轨没有名字时为空 */
  readonly name: string;
  readonly format: SubtitleFormat;
  /** 语言标签，取自文件名、容器或平台；认不出为 null */
  readonly language: string | null;
  readonly origin: SubtitleOrigin;
  /** 只有内嵌轨有 */
  readonly track?: EmbeddedTrack;
}

/** 页面读不了的内嵌轨，如 PGS、VobSub 这类位图字幕；菜单里列出、不可选 */
export interface UnavailableSubtitle extends Pick<SubtitleSource, 'name' | 'language'> {
  readonly track: EmbeddedTrack;
}

/**
 * 加载失败的原因。字幕文件：宿主拒绝读取、其他读取失败、读到了但解析不出一条字幕；
 * 内嵌轨：宿主不支持这条轨的编码或压缩方式、其他读取失败、解析不出一条字幕
 */
export type SubtitleNotice =
  'denied' | 'failed' | 'empty' | 'trackUnsupported' | 'trackFailed' | 'trackEmpty';

export interface SubtitleState {
  /** 正在播的视频：本地文件的路径或在线视频的键；没有时为 null，字幕的入口都不出现 */
  readonly video: string | null;
  /** 同名字幕在前，按文件名排序；其次是内嵌轨，按容器顺序；手动加载的接在后面 */
  readonly sources: readonly SubtitleSource[];
  readonly unavailable: readonly UnavailableSubtitle[];
  /** 正在显示的那一条的路径；字幕关着为 null */
  readonly selected: string | null;
  readonly cues: readonly SubtitleCue[];
  /** 秒，正数让字幕晚出现；只对这次播放有效，换文件归零 */
  readonly offset: number;
  /** 找同名字幕时宿主拒绝读取视频所在目录 */
  readonly denied: boolean;
  /** 在线视频没有字幕可选，来源答复字幕要登录后才能取 */
  readonly loginRequired: boolean;
  /** 最近一次加载失败的原因；下一次加载或换文件时清掉 */
  readonly notice: SubtitleNotice | null;
}

export interface SubtitlesService {
  readonly state: Atom<SubtitleState>;
  /** `path` 为 null 时关闭字幕。选择记在这个视频上，下次播放照用 */
  select(path: string | null): Promise<void>;
  /** 开着就关；关着就打开上次选的那条，没选过就按界面语言自动选。答切换后正在显示的那一条，关着为 null */
  toggle(): Promise<SubtitleSource | null>;
  /** 用系统对话框选一个字幕文件加入列表并显示；`title`、`filter` 是对话框标题与文件类型名 */
  load(title: string, filter: string): Promise<void>;
  /** 偏移加 `seconds`，按 0.1 秒取整 */
  nudge(seconds: number): void;
  resetOffset(): void;
  /** 打开设置里的字幕样式；装配时没给为 null */
  readonly openSettings: (() => void) | null;
  dispose(): void;
}

export interface SubtitlesDeps {
  /** 正在播的视频：本地文件的路径，或在线视频的键（选择按它记）；画面没就绪时为 null */
  readonly video: Atom<string | null>;
  /**
   * 在线视频随详情带来的字幕，与 `video` 同时变；本地文件为 null，这时到视频所在的目录找同名字幕。
   * 缺省都按本地文件处理
   */
  readonly provided?: Atom<readonly MusicVideoSubtitle[] | null>;
  /** 在线视频的字幕要登录后才能取，与 `provided` 同时变；缺省为 false */
  readonly needLogin?: Atom<boolean>;
  /** 本地视频文件里的字幕轨，与 `video` 同时变；缺省没有 */
  readonly embedded?: Atom<readonly MediaContainerTrack[]>;
  /** 界面语言，自动选择时优先这种语言的字幕 */
  readonly locale: Atom<string>;
  /** 界面语言确定后兑现。兑现前不做自动选择，以免按启动时的临时语言选字幕。缺省视为已确定 */
  readonly localeReady?: Promise<unknown>;
  readonly host?: SubtitlesFace;
  /** 缺省用页面的偏好存储；给 null 只在内存里记 */
  readonly storage?: PrefStorage | null;
  /** 打开设置里的字幕样式；缺省没有，字幕菜单里不出这个入口 */
  readonly openSettings?: () => void;
}

/** 记住选择的视频个数，超出时丢掉最久没播的 */
const REMEMBERED = 200;

const EMPTY: SubtitleState = {
  video: null,
  sources: [],
  unavailable: [],
  selected: null,
  cues: [],
  offset: 0,
  denied: false,
  loginRequired: false,
  notice: null,
};

// 视频路径到字幕路径，关闭记为 null；按最近播放的先后存，最近的在后
const choices = defineLocalPref<ReadonlyMap<string, string | null>>({
  key: 'default-theme.video-subtitles.v1',
  fallback: new Map(),
  parse(raw) {
    try {
      const saved: unknown = JSON.parse(raw);
      if (!Array.isArray(saved)) return undefined;
      const entries = saved.flatMap((entry: unknown) => {
        if (!Array.isArray(entry)) return [];
        const [video, subtitle]: unknown[] = entry;
        return typeof video === 'string' && (subtitle === null || typeof subtitle === 'string')
          ? [[video, subtitle] as const]
          : [];
      });
      return new Map(entries);
    } catch {
      return undefined;
    }
  },
  format: (value) => JSON.stringify([...value]),
});

function folderOf(path: string): { readonly directory: string; readonly stem: string } {
  const bare = path.replace(/^file:\/\//i, '');
  const cut = Math.max(bare.lastIndexOf('\\'), bare.lastIndexOf('/'));
  return { directory: bare.slice(0, cut), stem: bare.slice(cut + 1).replace(/\.[^.]+$/, '') };
}

function sourceOf(path: string, stem: string): SubtitleSource | null {
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  const format = subtitleFormatOf(name);
  return format
    ? { path, name, format, language: subtitleLanguage(name, stem), origin: 'file' }
    : null;
}

/**
 * 宿主能读出的内嵌字幕编码与读出的格式，与插件 `MatroskaContainer.cpp` 的 `TextFormat`、`Mp4Container.cpp` 的
 * `Subtitles` 一致；其余编码答 NOT_SUPPORTED
 */
function trackFormat(codec: string): SubtitleFormat | null {
  if (codec === 'S_TEXT/UTF8' || codec === 'tx3g') return 'srt';
  if (/^S_(?:TEXT\/)?(?:ASS|SSA)$/.test(codec)) return 'ass';
  return codec === 'S_TEXT/WEBVTT' || codec.startsWith('D_WEBVTT/') ? 'vtt' : null;
}

/** 内嵌轨分成能读的与读不了的 */
function embeddedSources(file: string, tracks: readonly MediaContainerTrack[]) {
  const readable: SubtitleSource[] = [];
  const unavailable: UnavailableSubtitle[] = [];
  tracks.forEach((item, index) => {
    const track = { id: item.id, number: index + 1, codec: item.codec };
    const label = {
      name: item.name ?? '',
      // `und` 是「未指定」，按语言比较时会被补全成英语
      language: item.language && item.language !== 'und' ? item.language : null,
    };
    const format = trackFormat(item.codec);
    if (format)
      readable.push({
        ...label,
        path: `${file}|track:${item.id}`,
        format,
        origin: 'embedded',
        track,
      });
    else unavailable.push({ ...label, track });
  });
  return { readable, unavailable };
}

/** 与界面语言最接近的一条；都不沾边时取第一条 */
function preferred(sources: readonly SubtitleSource[], locale: string): SubtitleSource | null {
  let best = sources[0] ?? null;
  let score = 0;
  for (const source of sources) {
    const next = languageScore(source.language, locale);
    if (next > score) {
      best = source;
      score = next;
    }
  }
  return best;
}

export function startSubtitles(store: Store, deps: SubtitlesDeps): SubtitlesService {
  const { video, provided, needLogin, embedded, locale, localeReady, host = fb, storage } = deps;
  choices.load(store, storage);
  loadSubtitleStyle(store, storage);
  const state = atom<SubtitleState>(EMPTY);
  const patch = (next: Partial<SubtitleState>) =>
    store.set(state, { ...store.get(state), ...next });
  /** 换一次视频加一；晚到的应答对不上就丢掉 */
  let generation = 0;
  /** 每次加载加一：连着选两条时，先发的读取晚到也不覆盖后选的 */
  let loads = 0;
  let disposed = false;
  /** 这个视频上读过的字幕，按路径 */
  const parsed = new Map<string, readonly SubtitleCue[]>();
  /** 这次播放里最后开着的那一条，C 键重新打开时用 */
  let lastOn: string | null = null;
  /** 正在播的是在线视频：没有所在的目录 */
  let online = false;

  function remember(subtitle: string | null): void {
    const file = store.get(state).video;
    if (!file) return;
    const next = new Map(store.get(choices.atom));
    next.delete(file);
    next.set(file, subtitle);
    for (const key of next.keys()) {
      if (next.size <= REMEMBERED) break;
      next.delete(key);
    }
    choices.set(store, next, storage);
  }

  async function readFile(source: SubtitleSource): Promise<SubtitleCue[] | SubtitleNotice> {
    const answer = await settle(() => host.file.read(source.path, { encoding: 'binary' }));
    if (!answer) return 'failed';
    if (answer.success === false) return answer.code === 'PERMISSION_DENIED' ? 'denied' : 'failed';
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(answer.content), (char) => char.charCodeAt(0));
    } catch {
      return 'failed';
    }
    const cues = parseSubtitles(decodeSubtitle(bytes), source.format);
    return cues.length ? cues : 'empty';
  }

  /** 时间在容器的时间轴上，与外挂字幕相同。Matroska 第一次读要扫描整个文件，可能要几秒 */
  async function readTrack(file: string, id: string): Promise<SubtitleCue[] | SubtitleNotice> {
    const answer = await settle(() => host.media.readSubtitleTrack(file, id));
    if (!answer) return 'trackFailed';
    if (answer.success === false)
      return answer.code === 'NOT_SUPPORTED' ? 'trackUnsupported' : 'trackFailed';
    const cues = parseSubtitles(answer.text, answer.format);
    return cues.length ? cues : 'trackEmpty';
  }

  async function read(source: SubtitleSource): Promise<readonly SubtitleCue[] | SubtitleNotice> {
    const cached = parsed.get(source.path);
    if (cached) return cached;
    const file = store.get(state).video;
    const cues =
      source.track && file ? await readTrack(file, source.track.id) : await readFile(source);
    if (typeof cues !== 'string') parsed.set(source.path, cues);
    return cues;
  }

  /** 读出并显示 `source`，成功后它不在列表里就接在后面；`save` 时把选择记在这个视频上 */
  async function show(source: SubtitleSource, save: boolean): Promise<void> {
    const mine = generation;
    const ticket = ++loads;
    const cues = await read(source);
    if (disposed || mine !== generation || ticket !== loads) return;
    if (typeof cues === 'string') {
      patch({ notice: cues });
      return;
    }
    const { sources } = store.get(state);
    lastOn = source.path;
    patch({
      sources: sources.some((item) => item.path === source.path) ? sources : [...sources, source],
      selected: source.path,
      cues,
      notice: null,
    });
    if (save) remember(source.path);
  }

  function hide(): void {
    loads += 1;
    patch({ selected: null, cues: [], notice: null });
    remember(null);
  }

  /** 在线视频的字幕已经随详情读好，放进已读的字幕里；自动选择时不选机器生成的 */
  function providedSources(file: string, list: readonly MusicVideoSubtitle[]) {
    const sources: SubtitleSource[] = [];
    const preferable: SubtitleSource[] = [];
    list.forEach((item, index) => {
      // `format` 用不上：读取时先查已读的字幕
      const source = {
        path: `${file}#${index}`,
        name: item.name,
        format: 'srt' as const,
        language: item.language,
        origin: 'online' as const,
      };
      parsed.set(source.path, item.cues);
      sources.push(source);
      if (!item.generated) preferable.push(source);
    });
    return { sources, preferable };
  }

  async function open(file: string | null): Promise<void> {
    const mine = ++generation;
    loads += 1;
    parsed.clear();
    lastOn = null;
    store.set(state, { ...EMPTY, video: file });
    if (!file) return;
    const list = provided ? store.get(provided) : null;
    const tracks = embedded ? store.get(embedded) : [];
    online = list !== null;
    const { directory, stem } = folderOf(file);
    let sources: SubtitleSource[];
    let preferable: readonly SubtitleSource[];
    if (list) {
      ({ sources, preferable } = providedSources(file, list));
      patch({ loginRequired: !list.length && needLogin !== undefined && store.get(needLogin) });
      await localeReady;
      if (disposed || mine !== generation) return;
    } else {
      const [listing] = await Promise.all([settle(() => host.file.list(directory)), localeReady]);
      if (disposed || mine !== generation) return;
      const prefix = `${stem.toLowerCase()}.`;
      const files =
        listing && listing.success !== false
          ? listing.files
              .filter((name) => name.toLowerCase().startsWith(prefix))
              .sort()
              .flatMap((name) => sourceOf(`${directory}\\${name}`, stem) ?? [])
          : [];
      const { readable, unavailable } = embeddedSources(file, tracks);
      sources = [...files, ...readable];
      preferable = sources;
      patch({
        denied: listing?.success === false && listing.code === 'PERMISSION_DENIED',
        unavailable,
      });
    }
    patch({ sources });
    const saved = store.get(choices.atom).get(file);
    if (saved === null) return;
    const target =
      saved === undefined
        ? preferred(preferable, store.get(locale))
        : (sources.find((item) => item.path === saved) ?? (list ? null : sourceOf(saved, stem)));
    if (target) await show(target, false);
  }

  // 在线视频的字幕随详情晚于画面到，视频的键不变，所以字幕变了也重新列出
  const input = atom((get) => [get(video), provided && get(provided), needLogin && get(needLogin)]);
  const off = store.sub(input, () => void open(store.get(video)));
  void open(store.get(video));

  return {
    state,
    async select(path) {
      if (path === null) return hide();
      const source = store.get(state).sources.find((item) => item.path === path);
      if (source) await show(source, true);
    },
    async toggle() {
      const current = store.get(state);
      if (current.selected) {
        hide();
        return null;
      }
      if (!current.video) return null;
      const wanted = lastOn ?? store.get(choices.atom).get(current.video);
      const source =
        current.sources.find((item) => item.path === wanted) ??
        preferred(current.sources, store.get(locale));
      if (source) await show(source, true);
      const { sources, selected } = store.get(state);
      return sources.find((item) => item.path === selected) ?? null;
    },
    async load(title, filter) {
      const file = store.get(state).video;
      if (!file) return;
      const mine = generation;
      const { directory, stem } = folderOf(file);
      const answer = await settle(() =>
        host.dialog.openFile({
          title,
          ...(online ? {} : { defaultPath: directory }),
          filters: [{ name: filter, extensions: [...SUBTITLE_EXTENSIONS] }],
        }),
      );
      if (disposed || mine !== generation || !answer || answer.success === false) return;
      if (answer.canceled) return;
      const [path] = answer.filePaths;
      if (!path) return;
      const source = sourceOf(path, stem);
      if (source) await show(source, true);
      else patch({ notice: 'empty' });
    },
    nudge(seconds) {
      patch({ offset: Math.round((store.get(state).offset + seconds) * 10) / 10 });
    },
    resetOffset() {
      patch({ offset: 0 });
    },
    openSettings: deps.openSettings ?? null,
    dispose() {
      disposed = true;
      generation += 1;
      off();
    },
  };
}
