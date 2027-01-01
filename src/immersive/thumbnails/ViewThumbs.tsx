import { FadeImage } from '../../kit/FadeImage.tsx';
import backdropFlow from './backdrop-flow.webp';
import backdropGlitter from './backdrop-glitter.webp';
import backdropIsolation from './backdrop-isolation.webp';
import backdropMesh from './backdrop-mesh.webp';
import backdropOff from './backdrop-off.webp';
import backdropTitanium from './backdrop-titanium.webp';
import bleed from './bleed.webp';
import coverflowFlat from './coverflow-flat.webp';
import coverflowShelf from './coverflow-shelf.webp';
import coverflowStairs from './coverflow-stairs.webp';
import focusDepth from './focus-depth.webp';
import focusStage from './focus-stage.webp';
import lyrics from './lyrics.webp';
import paperDark from './paper-dark.webp';
import paperLight from './paper-light.webp';
import styles from './ViewThumbs.module.css';

/** 歌词视图背景类型，取值与偏好一致；此处独立声明以避免缩略图反向依赖背景模块 */
export type BackdropThumbChoice = 'mesh' | 'flow' | 'glitter' | 'titanium' | 'isolation' | 'off';

const BACKDROP_SHOTS: Readonly<Record<BackdropThumbChoice, string>> = {
  mesh: backdropMesh,
  flow: backdropFlow,
  glitter: backdropGlitter,
  titanium: backdropTitanium,
  isolation: backdropIsolation,
  off: backdropOff,
};

/** 界面缩略图；按设置页最大显示宽度的 2 倍提供 380×238 高分屏截图 */
function Shot({ src, name }: { readonly src: string; readonly name: string }) {
  return <FadeImage className={styles.shot} src={src} alt="" draggable={false} data-shot={name} />;
}

/** 视图样式缩略图；图纸模式区分明暗主题，歌词视图固定为深色快照 */
export function SceneThumb({
  scene,
  dark,
}: {
  readonly scene: 'paper' | 'presets';
  readonly dark: boolean;
}) {
  if (scene === 'presets') return <Shot src={lyrics} name="lyrics" />;
  return dark ? (
    <Shot src={paperDark} name="paper-dark" />
  ) : (
    <Shot src={paperLight} name="paper-light" />
  );
}

/** 满幅封面缩略图；与歌词视图的那一张同一首、同一句 */
export function BleedThumb() {
  return <Shot src={bleed} name="bleed" />;
}

/** 分栏缩略图，就是歌词视图的那一张 */
export function SplitThumb() {
  return <Shot src={lyrics} name="lyrics" />;
}

/** 视图背景效果缩略图；以统一封面展示各背景渲染器在无前景干扰下的纯视觉表现 */
export function BackdropThumb({ choice }: { readonly choice: BackdropThumbChoice }) {
  return <Shot src={BACKDROP_SHOTS[choice]} name={`backdrop-${choice}`} />;
}

/** Coverflow 的样式，取值与偏好一致；此处独立声明以避免缩略图反向依赖舞台模块 */
export type CoverflowThumbStyle = 'flat' | 'stairs' | 'shelf';

const COVERFLOW_SHOTS: Readonly<Record<CoverflowThumbStyle, string>> = {
  flat: coverflowFlat,
  stairs: coverflowStairs,
  shelf: coverflowShelf,
};

/** Coverflow 样式缩略图；同一串演示专辑在各样式里的样子 */
export function CoverflowThumb({ style }: { readonly style: CoverflowThumbStyle }) {
  return <Shot src={COVERFLOW_SHOTS[style]} name={`coverflow-${style}`} />;
}

/** 聚焦歌词的换句动效，取值与偏好一致 */
export type FocusThumbMotion = 'depth' | 'stage';

const FOCUS_SHOTS: Readonly<Record<FocusThumbMotion, string>> = {
  depth: focusDepth,
  stage: focusStage,
};

/** 换句动效缩略图；各取最能看出区别的一刻 */
export function FocusThumb({ motion }: { readonly motion: FocusThumbMotion }) {
  return <Shot src={FOCUS_SHOTS[motion]} name={`focus-${motion}`} />;
}
