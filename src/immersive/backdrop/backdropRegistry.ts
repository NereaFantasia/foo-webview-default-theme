import {
  BackgroundRender,
  IsolationRenderer,
  MeshGradientRenderer,
  TitaniumRenderer,
  type BaseRenderer,
} from '@applemusic-like-lyrics/core';
import { fetchImage } from '../../host/fetchImage.ts';
import type { SwapDirection } from '../../playback/now-playing/trackSwap.ts';
import type { BackdropRegion } from '../scene/backdropRegion.ts';
import type { BeatFeed } from '../scene/beatFeed.ts';
import type { BackdropOptionPatch } from './backdropOptions.ts';
import type { BackdropRendererId } from './backdropChoice.ts';
import { createFlowBackdrop } from './flowBackdrop.ts';
import { createGlitterBackdrop } from './glitter/glitterBackdrop.ts';
import { createTitaniumBackdrop } from './titaniumLook.ts';

/** 沉浸视图背景渲染器抽象契约接口 */
export interface BackdropRenderer {
  /** 获取渲染器 canvas DOM 元素 */
  getElement(): HTMLElement;
  /** 更新当前封面图像源；空字符串退回中性底色 */
  setAlbum(source: string): Promise<void>;
  /** 设置渲染分辨率相对物理像素的缩放比例 */
  setRenderScale(scale: number): void;
  /** 设置归一化低频音量（0–1），用于驱动背景流动与脉冲律动 */
  setLowFreqVolume(volume: number): void;
  /** 不接音频时交给 `setLowFreqVolume` 的固定值，缺省是上游的 1 */
  readonly restVolume?: number;
  setFPS(fps: number): void;
  /** 流动速度倍率，1 是上游缺省，越大越快 */
  setFlowSpeed(speed: number): void;
  /** 渲染器自己的可调项，已换成上游的名字与单位；不认识的项忽略，网格渐变没有可调项 */
  setOptions(patch: BackdropOptionPatch): void;
  /** 静态节电模式开关；过渡动效结束后冻结帧率调度 */
  setStaticMode(enable: boolean): void;
  setHasLyric(hasLyric: boolean): void;
  /** 当前曲目的拍与鼓点，没有时为 `null`；不随拍的渲染器不实现 */
  setBeats?(feed: BeatFeed | null): void;
  /** 换曲时调用，早于新封面的 `setAlbum`；不响应换曲的渲染器不实现 */
  setSwap?(direction: SwapDirection): void;
  /** 压在背景上方的封面、文字与按键的位置；画面不随它们变化的渲染器不实现 */
  setRegions?(regions: readonly BackdropRegion[]): void;
  dispose(): void;
}

export interface BackdropRendererEntry {
  /** 筛选可尝试的渲染器。创建时仍可能因显卡或扩展不可用而失败 */
  supported(): boolean;
  /** 首次绘制延后时，入场动效按整窗过渡的起点计时，单位为毫秒 */
  create(entryStart?: number): BackdropRenderer;
}

function once(probe: () => boolean): () => boolean {
  let known: boolean | undefined;
  return () => (known ??= probe());
}

/**
 * 在上游包装对象上扩充 `setOptions` 方法：各渲染器的配置参数未声明在统一接口，需获取具体渲染器实例下发
 * 直接挂载在原包装对象上，其余生命周期方法仍沿用既有包装逻辑
 *
 * 上游按地址自行加载封面，图床不答 CORS 许可时读不出颜色，所以 https 封面先取回再交给它
 */
function withOptions<R extends BaseRenderer>(
  host: BackgroundRender<R>,
  apply: (renderer: R, patch: BackdropOptionPatch) => void,
) {
  const load = host.setAlbum.bind(host);
  let latest = 0;
  return Object.assign(host, {
    async setAlbum(source: string) {
      const mine = ++latest;
      if (!source.startsWith('https:')) return load(source);
      const image = await fetchImage(source).then(
        (response) => (response.ok ? response.blob() : null),
        () => null,
      );
      if (mine !== latest) return;
      if (!image) return load(source);
      const url = URL.createObjectURL(image);
      await load(url).finally(() => URL.revokeObjectURL(url));
    },
    setOptions: (patch: BackdropOptionPatch) => apply(host.getRenderer(), patch),
  });
}

export const BACKDROP_RENDERERS: Readonly<Record<BackdropRendererId, BackdropRendererEntry>> = {
  titanium: {
    supported: once(() => TitaniumRenderer.isSupported()),
    create: () =>
      createTitaniumBackdrop(() =>
        withOptions(BackgroundRender.new(TitaniumRenderer), (renderer, patch) =>
          renderer.setOptions(patch),
        ),
      ),
  },
  mesh: {
    supported: once(() => MeshGradientRenderer.isSupported()),
    create: () => withOptions(BackgroundRender.new(MeshGradientRenderer), () => {}),
  },
  isolation: {
    supported: once(() => IsolationRenderer.isSupported()),
    create: () =>
      withOptions(BackgroundRender.new(IsolationRenderer), (renderer, patch) =>
        renderer.setOptions(patch),
      ),
  },
  // 窗口背景的流动色场；只要环境给得出 WebGL2 就能用
  flow: {
    supported: once(() => document.createElement('canvas').getContext('webgl2') !== null),
    create: () => createFlowBackdrop(),
  },
  // 创建上下文可能同步等待显卡。扩展支持情况在实际绘制用的上下文上检查，失败由适配层切换背景
  glitter: {
    supported: once(() => typeof WebGL2RenderingContext !== 'undefined'),
    create: (entryStart) => createGlitterBackdrop({ entryStart }),
  },
};
