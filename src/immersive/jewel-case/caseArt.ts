import { Color, type Texture, type WebGLRenderer } from 'three';
import { fetchImage } from '../../host/fetchImage.ts';
import { SAMPLE_SIZE } from '../../theme/coverColor.ts';
import {
  createCoverMotion,
  createCoverVideo,
  type CaseMotion,
  type CoverMotion,
} from './coverMotion.ts';
import { createTexturePool, spineKey, type TextureLease } from './caseTextures.ts';
import type { Choreography } from './choreography.ts';
import { printTexture, type JewelCase } from './jewelCase.ts';
import { printBack, type PrintAlbum } from './print/printBack.ts';
import { printColors, type PrintColors } from './print/printColors.ts';
import { printSpine, type SpinePrint } from './print/printSpine.ts';
import type { Weathering } from './weathering.ts';
import { backPrintOf, isDiscImage } from './scanArt.ts';
import { decodeCover, decodeImage, readScan, type ScanKind } from './scanFolder.ts';

/** CD 盒封面贴图的边长（像素） */
const COVER_SIZE = 512;
/** 同时读取的封面张数上限。一张读完后要到下一帧才会安排下一张，并行读取可减少这段等待 */
const COVER_READS = 3;
/**
 * 封底与碟面图的边长上限（像素）。扫描的封底绘制到约 1100 像素宽的纸面上，去除两侧书脊后约占原图宽度的九成。碟面在展开后才显示。
 * 取 128 的整数倍，与 `artworkRequestSize` 的尺寸阶梯一致，便于命中宿主的缩放缓存
 */
const EXTRA_PX = { back: 1280, disc: 1024 } as const;

/**
 * 获取宿主提供的封底或碟面图地址，图片边长不超过 `size`。图片内嵌在文件中，或由 foobar2000 按外部文件名规则查找。
 * `source` 是取图所用的曲目，宿主没有提供地址时返回 null。地址无法读取时视为没有图片
 */
export type HostArtUrl = (source: string, type: ScanKind, size: number) => Promise<string | null>;

// 飞入前半段只准备画面内的盒子，随后逐对增加两侧预取量，时间单位为毫秒
const ENTRY_VIEW_MS = 420;
const ENTRY_PAIR_MS = 100;
type ArtFrame = Pick<Choreography, 'phase' | 'rest' | 'formation' | 'engaged'>;

/**
 * 舞台共用的读图与印刷限额。飞入时优先解码正面，书脊排版和贴图上传各自错开。
 * 在编译期间先准备可见范围，飞入计时从实际起飞开始。用户开始浏览或开盒时立即恢复常规预取
 */
export function createArtGate(wake: () => void) {
  let started: number | null = null;
  let origin: number | null = null;
  let spineUsed = false;
  const gate = {
    covers: createTexturePool<CoverRead>(),
    spines: createTexturePool<AgedSpine>(),
    printingKeys: new Set<string>(),
    reading: 0,
    scanning: false,
    yielded: false,
    suspended: false,
    reduced: false,
    limited: false,
    wake,
    // 「之前的曲目」补到队首时，入场的盒子随整表平移，用户没有滚动
    shift(delta: number) {
      if (origin !== null) origin += delta;
    },
    beginFrame({ phase, rest, formation, engaged }: ArtFrame, now: number): number {
      if (phase === 'off') started = null;
      if (started === null && phase === 'on') {
        origin = rest;
        started = now;
      }
      if (engaged || rest !== origin || gate.reduced || formation.flat) origin = null;
      const elapsed = started === null ? 0 : now - started;
      const pairs = Math.max(0, Math.floor((elapsed - ENTRY_VIEW_MS) / ENTRY_PAIR_MS));
      gate.limited =
        !formation.flat &&
        !gate.reduced &&
        (phase === 'off' || origin !== null) &&
        pairs < formation.margin;
      spineUsed = false;
      return gate.limited ? pairs : formation.margin;
    },
    takeSpine(work: 'layout' | 'upload'): boolean {
      if (work === 'layout' && gate.printingKeys.size >= (gate.limited ? 1 : SPINE_PRINTS))
        return false;
      if (!gate.limited) return true;
      // 编译时可以排版，但不预先积压一批等待上传的贴图
      if (spineUsed || (work === 'upload' && started === null)) return false;
      spineUsed = true;
      return true;
    },
    get canPrintBack(): boolean {
      return !gate.limited || !spineUsed;
    },
  };
  return gate;
}

type ArtGate = ReturnType<typeof createArtGate>;

/**
 * 最近印好的书脊原图，每张约 1.6 MiB。已上架的盒子共用做旧贴图，
 * 此处只为短距离折返保留少量原图，移出后仍在使用的贴图不受影响
 */
const SPINES = new Map<string, SpinePrint>();
const SPINE_LIMIT = 4;
/** 同时印刷的书脊条数上限。排版与贴图在主线程上进行，SVG 在其他线程上解码，两条交替印刷可减少主线程的空闲 */
const SPINE_PRINTS = 2;
/** 读取失败的图片地址，包括封面与宿主提供的封底、碟面图。盒子重建后也不再重试，数量达到上限时全部清除 */
const FAILED = new Set<string>();
const FAILED_LIMIT = 500;

/** 一张专辑的封底与碟面图，没有时为 null */
interface Extra {
  readonly back: HTMLCanvasElement | null;
  readonly disc: ImageBitmap | null;
}
/**
 * 最近读取的封底与碟面图，以取图所用的曲目为键，由同一专辑的多只盒子共用，盒子重新进入范围时无需重新读取。
 * 每项最多约 8 MB。移出缓存的图片可能仍由盒子使用，因此不在此处关闭
 */
const EXTRAS = new Map<string, Extra>();
const EXTRA_LIMIT = 8;

function markFailed(url: string) {
  if (FAILED.size >= FAILED_LIMIT) FAILED.clear();
  FAILED.add(url);
}

function remember<T>(cache: Map<string, T>, limit: number, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  for (const oldest of cache.keys()) {
    if (cache.size <= limit) break;
    cache.delete(oldest);
  }
}

/** 封面内页：模糊并压暗的封面，展开后作为曲目表的背景 */
function pageCanvas(image: ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  context.fillStyle = new Color(0x0d0c10).getStyle();
  context.fillRect(0, 0, 256, 256);
  context.filter = 'blur(18px) brightness(.4) saturate(1.25)';
  context.drawImage(image, -38, -38, 332, 332);
  return canvas;
}

/** 没有封面时用于书脊取色与贴图的素色方块。存放在内存中，印刷书脊时读取像素无需等待显卡 */
function blankCover(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context) {
    context.fillStyle = new Color(0x2a2a30).getStyle();
    context.fillRect(0, 0, 8, 8);
  }
  return canvas;
}

/** 读取封面，解码时一并取色。响应失败或无法解码时为 null */
async function loadCover(url: string, side: number, signal: AbortSignal) {
  const response = await fetchImage(url, signal);
  if (!response.ok) return null;
  const size = { width: side, height: side };
  return decodeCover(await response.blob(), size, SAMPLE_SIZE, signal);
}

interface CoverPrint {
  readonly url: string;
  readonly side: number;
  readonly image: ImageBitmap;
  readonly front: Texture;
  readonly page: Texture;
  readonly colors: PrintColors | undefined;
}

interface CoverRead {
  readonly ready: Promise<CoverPrint | null>;
  dispose(): void;
}

interface AgedSpine {
  readonly texture: Texture;
  readonly colors: PrintColors;
  dispose(): void;
}

/** 读取名额只计尚未结束的解码。封面和内页的生命周期延续到最后一只盒子和最后一项印刷完成 */
function startCover(
  url: string,
  side: number,
  renderer: WebGLRenderer,
  gate: ArtGate,
): CoverRead | null {
  if (gate.reading >= (gate.limited ? 2 : COVER_READS) || gate.yielded) return null;
  const controller = new AbortController();
  const { signal } = controller;
  gate.reading++;
  let printed: CoverPrint | null = null;
  const ready = loadCover(url, side, signal)
    .catch(() => null)
    .then((decoded) => {
      gate.reading--;
      gate.wake();
      if (!decoded) {
        if (!signal.aborted) markFailed(url);
        return null;
      }
      const image = decoded.bitmap;
      if (signal.aborted) {
        image.close();
        return null;
      }
      let front: Texture | undefined;
      try {
        const colors = decoded.profile ? printColors(decoded.profile) : undefined;
        front = printTexture(image, renderer);
        const page = printTexture(pageCanvas(image), renderer);
        printed = { url, side, image, front, page, colors };
        return printed;
      } catch {
        front?.dispose();
        image.close();
        markFailed(url);
        return null;
      }
    });
  return {
    ready,
    dispose() {
      controller.abort();
      if (!printed) return;
      printed.front.dispose();
      printed.page.dispose();
      printed.image.close();
    },
  };
}

/**
 * 一只盒子的印刷品，包括封面与内页、书脊、封底和碟面
 *
 * - 书脊在封面读取完成或确定没有封面后印刷
 * - 封底在盒背朝向镜头时印刷，配色与书脊相同
 * - 封底与碟面图优先取自宿主，没有或比例不符时查找专辑目录中的扫描件。比例相符的封底图取代生成的封底，
 *   接近正方形的碟面图取代碟面上的封面
 * - 封面地址暂缺时保留当前封面，地址改变时等待新图读取完成再替换，避免切歌时显示素色纸
 * - 设置动图或短片（`setMotion`）后逐帧播放，第一帧就绪前仍显示静态封面
 *
 * 静态封面、内页和同一版书脊由舞台共用。动态封面和翻面状态属于单只盒子
 */
export function createCaseArt(
  box: JewelCase,
  renderer: WebGLRenderer,
  gate: ArtGate,
  hostArt: HostArtUrl,
  weathering: Weathering,
  /** 平面封面的卡片时提供。卡片不印刷书脊，封面按 `coverSize()` 像素的正方形解码。为 null 时采用 CD 盒的尺寸 */
  flat: { readonly coverSize: () => number } | null = null,
) {
  let url: string | null = null;
  let album: PrintAlbum | null = null;
  let wantedSpine: string | null = null;
  let requestedSide = 0;
  let loading: Pick<AbortController, 'abort'> | null = null;
  let cover: (CoverPrint & { readonly lease: TextureLease<CoverRead> }) | null = null;
  let spine: {
    readonly key: string;
    readonly aged: TextureLease<AgedSpine>;
    readonly colors: PrintColors;
  } | null = null;
  let back: { readonly key: string; readonly texture: Texture } | null = null;
  let extra: {
    readonly source: string;
    readonly back: HTMLCanvasElement | null;
    readonly disc: Texture | null;
  } | null = null;
  let extraFor: string | null = null;
  let motion: {
    readonly url: string;
    readonly player: CoverMotion;
    texture: Texture | null;
  } | null = null;
  let disposed = false;

  /** 更新封面的外侧。动态画面的第一帧就绪后显示它，否则显示静态封面 */
  function showFront() {
    box.setPrint('cover', motion?.texture ?? cover?.front ?? null);
  }
  function dropMotion() {
    if (!motion) return;
    motion.player.dispose();
    const texture = motion.texture;
    motion = null;
    if (texture) {
      showFront();
      texture.dispose();
    }
  }

  function dropSpine() {
    if (!spine) return;
    box.setPrint('wrap', null);
    spine.aged.release();
    spine = null;
  }
  function dropExtra() {
    if (!extra) return;
    if (extra.disc) {
      box.setPrint('disc', null);
      extra.disc.dispose();
    }
    extra = null;
  }
  function dropBack() {
    if (!back) return;
    box.setPrint('back', null);
    box.fitBack(false);
    back.texture.dispose();
    back = null;
  }

  function readCover(want: string, side: number) {
    const lease = gate.covers(JSON.stringify([want, side]), () =>
      startCover(want, side, renderer, gate),
    );
    if (!lease) return;
    const request = { abort: lease.release };
    loading = request;
    void lease.value.ready.then((printed) => {
      if (loading !== request) return;
      loading = null;
      if (!printed || disposed || url !== want) {
        lease.release();
        return;
      }
      const previous = cover;
      cover = { ...printed, lease };
      wantedSpine = null;
      showFront();
      box.setPrint('page', cover.page);
      previous?.lease.release();
      // 共用已经解码的图时没有新的读取完成通知。舞台可能已在上一帧停下
      gate.wake();
    });
  }

  function showSpine(key: string): boolean {
    const aged = gate.spines(key, () => {
      const printed = SPINES.get(key);
      if (!printed || !gate.takeSpine('upload')) return null;
      const target = weathering.bake(printed.canvas, printed.wear);
      return { texture: target.texture, colors: printed.colors, dispose: () => target.dispose() };
    });
    if (!aged) return false;
    dropSpine();
    spine = { key, aged, colors: aged.value.colors };
    box.setPrint('wrap', aged.value.texture);
    // 封底沿用书脊的配色，书脊更换后需要重新印刷
    if (back) {
      dropBack();
      ensureBack();
    }
    return true;
  }

  function printWrap(want: PrintAlbum, key: string) {
    gate.printingKeys.add(key);
    const held = cover?.lease.retain();
    void printSpine(want, cover?.image ?? blankCover(), cover?.colors)
      .catch(() => null)
      .then((printed) => {
        held?.release();
        // 印刷由舞台共用。发起印刷的盒子离场后，其他盒子仍可取走原图
        if (!gate.printingKeys.delete(key)) return;
        gate.wake();
        if (!printed) return;
        remember(SPINES, SPINE_LIMIT, key, printed);
        // 飞入时由下一帧按距中心的远近取缓存，避免异步完成的几张书脊同时上传
        if (!disposed && !gate.suspended && !gate.limited && wantedSpine === key) showSpine(key);
      });
  }

  /** 使封底与当前的专辑及封底图一致，重新印刷时返回 true。平面封面只使用宿主提供或扫描的封底图，不印刷生成的封底 */
  function ensureBack(): boolean {
    if (!album) return false;
    const art = extra?.back ?? null;
    if (flat && !art) {
      dropBack();
      return false;
    }
    const key = art ? `art:${extra?.source}` : JSON.stringify(album);
    if (back?.key === key) return false;
    dropBack();
    back = { key, texture: printTexture(art ?? printBack(album, spine?.colors), renderer) };
    box.setPrint('back', back.texture);
    box.fitBack(art !== null);
    return true;
  }

  async function readHost(source: string, type: ScanKind, signal: AbortSignal) {
    const url = await hostArt(source, type, EXTRA_PX[type]);
    if (!url || FAILED.has(url) || signal.aborted) return null;
    const response = await fetch(url, { signal });
    if (!response.ok) {
      markFailed(url);
      return null;
    }
    return decodeImage(await response.blob(), null, signal);
  }

  /** 查找封底与碟面图，宿主提供的不可用时查找扫描件。`file` 是曲目文件的路径，没有本地文件时为空串 */
  async function findExtra(source: string, file: string, signal: AbortSignal): Promise<Extra> {
    const read = (type: ScanKind) => readHost(source, type, signal).catch(() => null);
    const scan = (type: ScanKind) =>
      file && !signal.aborted
        ? readScan(file, type, EXTRA_PX[type], signal).catch(() => null)
        : null;
    const usableBack = (image: ImageBitmap | null) => {
      const canvas = image && backPrintOf(image);
      image?.close();
      return canvas;
    };
    const usableDisc = (image: ImageBitmap | null) => {
      if (image && isDiscImage(image)) return image;
      image?.close();
      return null;
    };
    const [hostBack, hostDisc] = await Promise.all([read('back'), read('disc')]);
    const back = usableBack(hostBack) ?? usableBack(await scan('back'));
    const disc = usableDisc(hostDisc) ?? usableDisc(await scan('disc'));
    return { back, disc };
  }

  function readExtra(source: string, file: string) {
    const controller = new AbortController();
    loading = controller;
    extraFor = source;
    gate.scanning = true;
    const none: Extra = { back: null, disc: null };
    const found = findExtra(source, file, controller.signal).catch(() => none);
    void found.then((result) => {
      gate.scanning = false;
      if (loading === controller) loading = null;
      if (extraFor === source) extraFor = null;
      gate.wake();
      if (controller.signal.aborted) {
        result.disc?.close();
        return;
      }
      remember(EXTRAS, EXTRA_LIMIT, source, result);
      if (!disposed) showExtra(source, result);
    });
  }

  function showExtra(source: string, found: Extra) {
    dropExtra();
    extra = { source, back: found.back, disc: found.disc && printTexture(found.disc, renderer) };
    if (extra.disc) box.setPrint('disc', extra.disc);
    // 封底已经印刷过的，换用宿主提供或扫描的封底图
    if (back) ensureBack();
  }

  return {
    /**
     * 每帧调用一次，返回该盒子是否仍在等待封面或书脊。`distance` 是到选中项的距离（只），不超过 `near` 时才读取封面并印刷书脊。
     * `nextUrl` 为 null 表示没有封面，为 undefined 表示尚未取得封面地址
     */
    update(
      nextUrl: string | null | undefined,
      nextAlbum: PrintAlbum,
      distance: number,
      near: number,
    ): boolean {
      const side = flat?.coverSize() ?? COVER_SIZE;
      if (nextUrl && (nextUrl !== url || side !== requestedSide)) {
        url = nextUrl;
        requestedSide = side;
        loading?.abort();
        loading = null;
      }
      if (album !== nextAlbum) wantedSpine = null;
      album = nextAlbum;
      if (distance > near) return false;
      // 尚不确定有无封面时不印刷，避免先印素色纸、取得封面后再重新印刷
      if (url === null && nextUrl === undefined) return true;
      let waiting = false;
      if (url && (cover?.url !== url || cover.side !== requestedSide) && !FAILED.has(url)) {
        waiting = true;
        if (!loading) readCover(url, requestedSide);
        // 第一张封面读取完成前不印刷书脊，避免重复印刷
        if (!cover) return true;
      }
      if (flat) return waiting;
      const key = (wantedSpine ??= spineKey(album, cover));
      if (spine?.key === key || showSpine(key)) return waiting;
      if (!SPINES.has(key) && !gate.printingKeys.has(key) && gate.takeSpine('layout'))
        printWrap(album, key);
      return true;
    },
    /**
     * 读取封底与碟面图，同一时刻只为一只盒子读取。应在范围内的盒子都取得封面与书脊之后调用：
     * 扫描件读取耗时长，其中 JPEG、PNG 与封面共用解码 Worker，提前读取会推迟封面。
     * `source` 是向宿主请求图片所用的曲目，`file` 是曲目文件的本地路径，用于查找扫描件
     */
    fetchExtra(source: string, file: string) {
      if (!source || extra?.source === source || extraFor === source) return;
      const known = EXTRAS.get(source);
      if (known) showExtra(source, known);
      else if (!loading && !gate.scanning && !gate.yielded) readExtra(source, file);
    },
    /** 翻到背面时调用，立即印刷封底。书脊尚未印好时采用中性配色 */
    ensureBack,
    /** 封面 `want` 是否已印好，或已确定无法读取 */
    showsCover: (want: string): boolean => cover?.url === want || FAILED.has(want),
    /** 是否已读取到宿主提供或扫描的封底图 */
    hasBackArt: (): boolean => (extra?.back ?? null) !== null,
    /**
     * 盒背朝向镜头时调用（如书架右侧的盒子）。书脊印好后才印刷，使封底直接采用书脊的配色，无需重新印刷。
     * 本次印刷了封底时返回 true
     */
    revealBack: (): boolean => spine !== null && ensureBack(),
    /** 设置封面的动态画面，传入 null 时移除。地址未改变时只更新是否暂停 */
    setMotion(source: CaseMotion | null) {
      if ((motion?.url ?? null) !== (source?.url ?? null)) {
        dropMotion();
        if (source) {
          const create = source.video ? createCoverVideo : createCoverMotion;
          motion = { url: source.url, player: create(source.url, COVER_SIZE), texture: null };
        }
      }
      if (source) motion?.player.setPaused?.(source.paused);
    },
    /** 每帧调用一次，到达换帧时刻时更新画面。画面还会变时返回 true，舞台应继续绘制 */
    animate(now: number): boolean {
      if (!motion) return false;
      if (motion.player.tick(now)) {
        if (motion.texture) motion.texture.needsUpdate = true;
        else {
          motion.texture = printTexture(motion.player.canvas, renderer);
          showFront();
        }
      }
      return motion.player.running?.() ?? true;
    },
    dispose() {
      disposed = true;
      dropMotion();
      loading?.abort();
      cover?.lease.release();
      dropSpine();
      dropBack();
      dropExtra();
    },
  };
}

export type CaseArt = ReturnType<typeof createCaseArt>;
