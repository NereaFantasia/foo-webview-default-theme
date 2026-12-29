import { useCallback, useState, type ImgHTMLAttributes, type SyntheticEvent } from 'react';
import styles from './FadeImage.module.css';

/** 本次运行里加载完过的地址，再次挂上时不重播淡入；到上限时清空 */
const loadedUrls = new Set<string>();
const LOADED_LIMIT = 400;

/** 图挂上时还没到齐就藏起来 */
function hide(image: HTMLImageElement | null, src: string) {
  if (!image || (image.complete && image.naturalWidth > 0)) return;
  const seen = loadedUrls.has(src);
  // 对象地址的数据已经在内存里，不会分段到达；快速滚动时重新挂上的封面少藏一帧
  if (seen && src.startsWith('blob:')) return;
  image.dataset['loading'] = '';
  if (seen) image.dataset['instant'] = '';
}

function reveal(image: HTMLImageElement, src: string) {
  if (loadedUrls.size >= LOADED_LIMIT) loadedUrls.clear();
  loadedUrls.add(src);
  image.removeAttribute('data-loading');
}

type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { readonly src: string };

function Fading({ src, className, onLoad, ...rest }: ImageProps) {
  const [first] = useState(src);
  const mount = useCallback((image: HTMLImageElement | null) => hide(image, first), [first]);
  return (
    <img
      {...rest}
      ref={mount}
      src={src}
      className={className ? `${styles.image} ${className}` : styles.image}
      onLoad={(event) => {
        reveal(event.currentTarget, src);
        onLoad?.(event);
      }}
    />
  );
}

/**
 * 整张到齐才显示的图片。浏览器缺省收到一段画一段，网络慢时图从上往下逐层出现；界面里的图都用它画，
 * 已经由别处等到加载完的除外
 *
 * 第一次加载完时淡入，加载过的地址直接显示，在缓存里的图挂上就有。隐藏靠挂载时写上的 `data-loading`，
 * 去掉 data 属性的节点副本因此照常可见。
 * `steady` 用于同一张图换一档尺寸：旧图留到新图到齐。缺省时换地址当作换了一张图，旧图当场撤掉
 */
export function FadeImage({
  steady = false,
  ...props
}: ImageProps & { readonly steady?: boolean }) {
  return <Fading key={steady ? undefined : props.src} {...props} />;
}

/** 给 Fluent 组件的图片插槽（如 `Avatar` 的 `image`）用的同一套属性：插槽自己画 `<img>`，换不成 `FadeImage` */
export const fadeImageSlot = (src: string) => ({
  src,
  className: styles.image,
  ref: (image: HTMLImageElement | null) => hide(image, src),
  onLoad: (event: SyntheticEvent<HTMLImageElement>) => reveal(event.currentTarget, src),
});
