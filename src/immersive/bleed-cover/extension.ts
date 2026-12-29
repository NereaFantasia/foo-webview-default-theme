/**
 * 居中时满幅封面向左右两侧的延续：以封面的左右边界为轴镜像，边界两侧的内容因此相连；
 * 模糊由近到远逐级加重。画面不透明，褪进背景由外层的遮罩完成（`feather.ts` 的 `EXTENSION_FEATHER`）。
 * 每张封面只画一次，之后作为静态图层合成
 */

/** 封面在盒子里的取景，数值同 `BleedLook` */
interface ExtensionLook {
  readonly zoom: number;
  readonly focusX: number;
  readonly focusY: number;
  readonly blur: number;
}

/** canvas 相对显示尺寸的比例。各级都经过模糊，低分辨率已足够 */
const SCALE = 0.5;

/**
 * 各级模糊，由内到外，外一级垫在内一级底下。`blur` 为纵向半径（`BleedLook.blur` 为 `BASE_BLUR` 时的显示像素），横向为它的 `stretch` 倍；
 * `from`、`to` 是这一级开始变淡与完全消失的位置，为距封面中线的距离，以盒宽的百分数计，50 是封面边界，最外一级铺满；
 * 等透明度线是椭圆，`tall` 是它的高宽比相对盒子高宽比的倍数
 */
const LEVELS = [
  { blur: 14, stretch: 1, fade: { from: 36, to: 54, tall: 3.5 } },
  { blur: 38, stretch: 2, fade: { from: 42, to: 68, tall: 2.6 } },
  { blur: 64, stretch: 3.5, fade: null },
] as const;
const BASE_BLUR = 12;
/** 模糊强度调得很低时仍保留的倍率，否则两侧会出现清晰的镜像 */
const LEAST_BLUR = 0.5;
/** 渐隐取多少段折线 */
const STOPS = 12;

/** 盒子左右两侧各延伸一个盒宽，总宽为盒宽的三倍 */
const EXTENSION_SPAN = 3;

const smooth = (t: number): number => t * t * (3 - 2 * t);

function surface(width: number, height: number) {
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(width)),
    Math.max(1, Math.round(height)),
  );
  return { canvas, context: canvas.getContext('2d') };
}

/** 由正中向外渐隐：距中线 `from` 以内不透明，到 `to` 处全透明。只取透明度，颜色不影响结果 */
function fadeOut(
  context: OffscreenCanvasRenderingContext2D,
  { width, height }: { readonly width: number; readonly height: number },
  { from, to, tall }: { readonly from: number; readonly to: number; readonly tall: number },
): void {
  const box = width / EXTENSION_SPAN;
  const reach = (to / 100) * box;
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, reach);
  for (let index = 0; index <= STOPS; index += 1) {
    const t = index / STOPS;
    gradient.addColorStop(
      (from + (to - from) * t) / to,
      `color-mix(in srgb, CanvasText ${100 * (1 - smooth(t))}%, transparent)`,
    );
  }
  const ratio = (tall * height) / box;
  context.globalCompositeOperation = 'destination-in';
  context.setTransform(1, 0, 0, ratio, width / 2, height / 2);
  context.fillStyle = gradient;
  context.fillRect(-width / 2, -height / 2 / ratio, width, height / ratio);
}

/** 将封面的延续画到 `target`，盒子尺寸为显示像素。环境不支持 2D canvas 时不绘制 */
export function paintExtension(
  target: HTMLCanvasElement,
  image: HTMLImageElement,
  box: { readonly width: number; readonly height: number },
  look: ExtensionLook,
): void {
  const output = target.getContext('2d');
  const { naturalWidth, naturalHeight } = image;
  if (!output || naturalWidth === 0 || naturalHeight === 0) return;
  const width = Math.round(box.width * SCALE);
  const height = Math.round(box.height * SCALE);
  const strength = Math.max(LEAST_BLUR, look.blur / BASE_BLUR) * SCALE;
  // 上下也作镜像，模糊不会使顶边与底边变淡
  const pad = Math.min(height, Math.ceil(LEVELS[2].blur * strength * 3));
  const tile = surface(width, height);
  const field = surface(width * EXTENSION_SPAN, height + pad * 2);
  if (!tile.context || !field.context) return;

  const cover = Math.max(width / naturalWidth, height / naturalHeight) * (look.zoom / 100);
  const [w, h] = [naturalWidth * cover, naturalHeight * cover];
  tile.context.imageSmoothingQuality = 'high';
  tile.context.drawImage(
    image,
    ((width - w) * look.focusX) / 100,
    ((height - h) * look.focusY) / 100,
    w,
    h,
  );
  for (const column of [0, 1, 2]) {
    for (const row of [-1, 0, 1]) {
      const [flipX, flipY] = [column === 1 ? 1 : -1, row === 0 ? 1 : -1];
      field.context.setTransform(
        flipX,
        0,
        0,
        flipY,
        (column + (flipX < 0 ? 1 : 0)) * width,
        pad + (row + (flipY < 0 ? 1 : 0)) * height,
      );
      field.context.drawImage(tile.canvas, 0, 0);
    }
  }

  target.width = field.canvas.width;
  target.height = height;
  for (const { blur, stretch, fade } of [...LEVELS].reverse()) {
    // 先压窄再作各向同性的模糊，放回原宽后横向半径即为纵向的 `stretch` 倍
    const narrow = surface(field.canvas.width / stretch, field.canvas.height);
    const level = surface(target.width, target.height);
    if (!narrow.context || !level.context) return;
    narrow.context.filter = `blur(${blur * strength}px)`;
    narrow.context.drawImage(field.canvas, 0, 0, narrow.canvas.width, narrow.canvas.height);
    level.context.imageSmoothingQuality = 'high';
    // 放大后的逐像素线性插值在大片渐变上显出竖纹，再轻微模糊一次
    level.context.filter = `blur(${stretch * 1.5}px)`;
    level.context.drawImage(narrow.canvas, 0, -pad, target.width, field.canvas.height);
    level.context.filter = 'none';
    if (fade) fadeOut(level.context, level.canvas, fade);
    output.drawImage(level.canvas, 0, 0);
  }
}
