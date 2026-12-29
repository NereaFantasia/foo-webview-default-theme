import { useCallback, useState, type ImgHTMLAttributes, type SyntheticEvent } from 'react';
import { FadeImage } from '../kit/FadeImage.tsx';
import styles from './CoverImage.module.css';

/** 长边超过短边的这个倍数时，封面不当方形处理 */
export const SQUARE_COVER_LIMIT = 1.1;

/** 量过的图是否不是方形，按地址记；虚拟列表的行重新挂载时直接取，不先按方形画一帧。到上限时清空 */
const shapes = new Map<string, boolean>();
const SHAPES_LIMIT = 400;

const isWide = (width: number, height: number) =>
  width > 0 && height > 0 && Math.max(width, height) > Math.min(width, height) * SQUARE_COVER_LIMIT;

type CoverImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  readonly src: string;
  /** 没在缓存里的图加载完淡入，同 `FadeImage` */
  readonly fade?: boolean;
};

/**
 * 方框里的封面，铺满整个框。图不是方形时（如视频的 16:9 画面）整张放进框里，空出的部分垫一层同一张图的
 * 放大模糊；减弱透明度与强制颜色下不垫，露出框自己的底色。`className` 加在外层上，框的大小、圆角与底色
 * 由调用方给；其余属性给图片
 */
export function CoverImage({ src, className, fade = false, onLoad, ...rest }: CoverImageProps) {
  const [measured, setMeasured] = useState<{ readonly src: string; readonly wide: boolean }>();
  const wide = measured?.src === src ? measured.wide : (shapes.get(src) ?? false);
  const measure = useCallback(
    (image: HTMLImageElement) => {
      if (!image.complete || image.naturalWidth === 0) return;
      const next = isWide(image.naturalWidth, image.naturalHeight);
      const cached = shapes.get(src);
      if (shapes.size >= SHAPES_LIMIT) shapes.clear();
      shapes.set(src, next);
      // 画出来的已经对了就不再渲染一次
      setMeasured((previous) =>
        (previous?.src === src ? previous.wide : cached) === next ? previous : { src, wide: next },
      );
    },
    [src],
  );
  // 已解码的图挂上时就量，提交前改好版式；其余的等加载完。淡入的图由 `FadeImage` 自己挂引用，只在加载完时量
  const ref = useCallback(
    (image: HTMLImageElement | null) => {
      if (image) measure(image);
    },
    [measure],
  );
  const props = {
    ...rest,
    src,
    className: styles.image,
    onLoad: (event: SyntheticEvent<HTMLImageElement>) => {
      measure(event.currentTarget);
      onLoad?.(event);
    },
  };
  return (
    <span
      className={className ? `${styles.root} ${className}` : styles.root}
      data-wide={wide || undefined}
    >
      {wide && <FadeImage className={styles.fill} src={src} alt="" draggable={false} aria-hidden />}
      {fade ? <FadeImage {...props} /> : <img {...props} ref={ref} />}
    </span>
  );
}
