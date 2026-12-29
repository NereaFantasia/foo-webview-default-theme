import {
  LIGHT_LAYERS,
  paintLayer,
  traceLight,
  type LightMaps,
  type Corners,
  type LightScheme,
  type Rgb,
} from './beatLight.ts';

/** 光线追踪要几百毫秒，放在 Worker 里。尺寸不变时只重新上色 */
export interface BeatLightRequest {
  /** CSS 像素 */
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly corners: Corners;
  readonly scheme: LightScheme;
  /** CSS 颜色 */
  readonly base: string;
  readonly hot: string;
}

export interface BeatLightReply {
  readonly request: BeatLightRequest;
  /** 各层的图，长度 `LIGHT_LAYERS` */
  readonly images: readonly ImageBitmap[];
}

let traced: { size: string; light: LightMaps } | undefined;

function readColor(color: string): Rgb {
  const context = new OffscreenCanvas(1, 1).getContext('2d');
  if (!context) return [255, 255, 255];
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return [red, green, blue];
}

addEventListener('message', ({ data }: MessageEvent<BeatLightRequest>) => {
  const { width, height, scale, corners } = data;
  const size = [width, height, scale, corners.left, corners.right].join();
  if (traced?.size !== size) traced = { size, light: traceLight(width, height, scale, corners) };
  const { light } = traced;
  const colors = { scheme: data.scheme, base: readColor(data.base), hot: readColor(data.hot) };
  const images = Array.from({ length: LIGHT_LAYERS }, (_, layer) => {
    const canvas = new OffscreenCanvas(light.width, light.height);
    canvas
      .getContext('2d')
      ?.putImageData(new ImageData(paintLayer(light, layer, colors), light.width), 0, 0);
    return canvas.transferToImageBitmap();
  });
  const reply: BeatLightReply = { request: data, images };
  postMessage(reply, { transfer: images });
});
