import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef } from 'react';
import { miniOnlyAtom } from '../../host/miniWindow.ts';
import { useService } from '../../kit/useService.ts';
import { mainHistoryAtom } from '../../nav/navHistory.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { litBeatsKey, type LitBeat } from '../litBeats.ts';
import { LIGHT_LAYERS } from './beatLight.ts';
import type { BeatLightReply, BeatLightRequest } from './beatLightWorker.ts';
import styles from './BeatLight.module.css';

/** 各层亮起后何时最亮、此后减到 1/e 要多久，毫秒：先是底边的直射，光再传到两端 */
const TIMES = [
  { peak: 25, fall: 115 },
  { peak: 50, fall: 75 },
  { peak: 95, fall: 85 },
  { peak: 150, fall: 130 },
  { peak: 215, fall: 160 },
] as const;
/** 从全暗到最亮，与亮一次的全长，毫秒 */
const ATTACK_MS = 45;
const TOTAL_MS = 720;
const KEYFRAMES = 24;

const FLASHES = TIMES.map(({ peak, fall }) => ({
  opacity: Array.from({ length: KEYFRAMES + 1 }, (_, index) => {
    if (index === KEYFRAMES) return 0;
    const time = (index / KEYFRAMES) * TOTAL_MS;
    return time < peak
      ? Math.max(0, 1 - (peak - time) / ATTACK_MS)
      : Math.exp((peak - time) / fall);
  }),
}));

/** 补光只用底边的直射和最近的一层反射，叠在尚未散尽的主光上 */
const FILL_MS = 230;
const FILL = [1, 0.32].map((gain) =>
  Array.from({ length: KEYFRAMES + 1 }, (_, index) => {
    const ms = (index / KEYFRAMES) * FILL_MS;
    const attack = Math.min(1, ms / 32);
    const decay = Math.exp(-Math.max(0, ms - 32) / 63);
    return gain * attack * decay * Math.min(1, (FILL_MS - ms) / 45);
  }),
);
// 直射层随补光向上展开，底边和向两端传开的反射层保持原位
const FILL_STRETCH = FILL[0].map((level) => `scaleY(${1 + 0.1 * level})`);

/** 外框改尺寸时等它停住这么久再重算，毫秒 */
const RESIZE_MS = 200;
/** 物理像素比超过它时不再加细 */
const MAX_SCALE = 2;

function openWorker(): Worker | null {
  try {
    return new Worker(new URL('./beatLightWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

/**
 * 随拍亮起：光从底边亮起，在外框内壁间反射着传到两端。铺满父元素，外框的圆角取自身的圆角，放在文字与图标下面
 * `bar` 为真时改按播放栏里的一层定位，见样式表。`immersive` 表示它在沉浸视图里：其余各处在沉浸视图盖住
 * 主窗时不亮，也不为它分析整轨。改尺寸途中与 Worker 起不来时不亮
 */
export function BeatLight({
  bar = false,
  immersive = false,
}: {
  readonly bar?: boolean;
  readonly immersive?: boolean;
}) {
  const beats = useService(litBeatsKey);
  const covered = useAtomValueRawSync(mainHistoryAtom).place.id === 'nowPlaying';
  const miniOnly = useAtomValueRawSync(miniOnlyAtom);
  const active = !miniOnly && (immersive || !covered);
  const box = useRef<HTMLDivElement>(null);
  const onBeat = useRef<(event: LitBeat) => void>(() => {});
  useEffect(() => {
    if (miniOnly) return;
    const host = box.current;
    const worker = openWorker();
    if (!host || !worker) return;
    const layers = [...host.querySelectorAll('canvas')];
    let asked = '';
    let painted = false;
    // 颜色经元素自己的 color 与 border-color 取到已解析的值。封面换色没有通知，每一拍核对一次，新颜色从下一拍起用
    const refresh = () => {
      const style = getComputedStyle(host);
      const height = host.clientHeight;
      // 样式表给的圆角可以大过高的一半，画出来是胶囊
      const corner = (radius: string) => Math.min(parseFloat(radius) || 0, height / 2);
      // 所在表面的深浅取 `color-scheme`，沉浸视图固定深色、可以和整窗不同。光色按它分，改完再读颜色
      const scheme = style.colorScheme === 'light' ? 'light' : 'dark';
      host.dataset['scheme'] = scheme;
      const request: BeatLightRequest = {
        width: host.clientWidth,
        height,
        scale: Math.min(MAX_SCALE, devicePixelRatio),
        corners: {
          left: corner(style.borderTopLeftRadius),
          right: corner(style.borderTopRightRadius),
        },
        scheme,
        base: style.color,
        hot: style.borderTopColor,
      };
      const key = JSON.stringify(request);
      if (!request.width || key === asked) return;
      asked = key;
      worker.postMessage(request);
    };
    worker.addEventListener('message', ({ data }: MessageEvent<BeatLightReply>) => {
      const key = JSON.stringify(data.request);
      data.images.forEach((image, layer) => {
        if (key === asked)
          layers[layer]?.getContext('bitmaprenderer')?.transferFromImageBitmap(image);
        else image.close();
      });
      painted ||= key === asked;
    });
    let resizing: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      // 改尺寸途中旧图是拉伸的，停掉正在亮的一次，重算好之前不再亮
      painted = false;
      asked = '';
      for (const layer of layers) for (const running of layer.getAnimations()) running.cancel();
      clearTimeout(resizing);
      resizing = setTimeout(() => {
        resizing = undefined;
        refresh();
      }, RESIZE_MS);
    });
    observer.observe(host);
    onBeat.current = (event) => {
      if (!host.clientWidth || resizing) return;
      refresh();
      if (!painted) return;
      if (event.kind === 'fill') {
        const gain = 0.32 + 0.32 * event.strength;
        FILL.forEach((curve, index) => {
          layers[index]?.animate(
            {
              opacity: curve.map((value) => gain * value),
              ...(index === 0 ? { transform: FILL_STRETCH } : {}),
            },
            { duration: FILL_MS, composite: 'add' },
          );
        });
        return;
      }
      layers.forEach((layer, index) => layer.animate(FLASHES[index] ?? null, TOTAL_MS));
    };
    return () => {
      onBeat.current = () => {};
      observer.disconnect();
      clearTimeout(resizing);
      worker.terminate();
    };
  }, [miniOnly]);
  // 登记与注销拍点单独做：进出沉浸视图时算好的光留着
  useEffect(
    () => (active ? beats.watch((event) => onBeat.current(event)) : undefined),
    [beats, active],
  );
  if (miniOnly) return null;
  return (
    <div
      ref={box}
      className={styles.light}
      data-bar={bar || undefined}
      data-beat-light
      aria-hidden="true"
    >
      {Array.from({ length: LIGHT_LAYERS }, (_, layer) => (
        <canvas key={layer} />
      ))}
    </div>
  );
}

/** 显示屏与经典样式的栏里垫在文字下的一层；播放栏关了这一项时整层不出，也不为它分析整轨 */
export function PlayerBarLight({ immersive = false }: { readonly immersive?: boolean }) {
  return useAtomValueRawSync(playerBarDisplayAtom).spectrum ? (
    <BeatLight bar immersive={immersive} />
  ) : null;
}
