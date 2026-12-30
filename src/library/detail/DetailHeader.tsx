import { makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Person48Regular } from '@fluentui/react-icons';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { AlbumIcon48 } from '../../kit/albumIcons.ts';
import { durationVar } from '../../motion/timing.ts';
import { KEY_GLYPH_STATES, TRAY_SURFACE } from '../../theme/keyTray.ts';
import { DetailChips, type DetailChip } from './DetailChips.tsx';
import { useSubtitle } from '../../track/Subtitle.tsx';
import { TitleMarks } from '../../track/TitleMarks.tsx';
import styles from './DetailHeader.module.css';

export const useDetailHeaderStyles = makeStyles({
  /** 主操作键：底色与浮起的质感由 `PrimaryPlayButton` 给，投影用的 `--key-lift` 由 `useKeyTrayVarStyles` 挂上 */
  action: {
    height: '40px',
    flexShrink: 0,
    paddingLeft: tokens.spacingHorizontalXL,
    paddingRight: tokens.spacingHorizontalXL,
  },
  /** 主操作键以外的键：各自一颗与主操作键同高的圆，图标 24，质感见 `TRAY_SURFACE`，悬停、按下只改图标的明暗 */
  key: {
    position: 'relative',
    flexShrink: 0,
    width: '40px',
    minWidth: '40px',
    height: '40px',
    padding: 0,
    transitionProperty: 'color, scale',
    transitionDuration: durationVar('faster'),
    transitionTimingFunction: tokens.curveLinear,
    '& .fui-Button__icon': { width: '24px', height: '24px', fontSize: '24px' },
    '@media (forced-colors: none)': {
      ...shorthands.borderWidth(0),
      ...TRAY_SURFACE,
      ...KEY_GLYPH_STATES,
      // 置灰的键悬停时 Fluent 另设透明底，也要盖过去
      ':hover': { backgroundColor: 'var(--key-fill)' },
      ':hover:active,:active:focus-visible': { backgroundColor: 'var(--key-fill)' },
    },
  },
  /** 带字的键：圆拉长成胶囊，图标 20，与 `key` 合用 */
  labelledKey: {
    '& .fui-Button__icon': { width: '20px', height: '20px', fontSize: '20px' },
    width: 'auto',
    paddingLeft: tokens.spacingHorizontalM,
    paddingRight: tokens.spacingHorizontalL,
    whiteSpace: 'nowrap',
  },
  link: {
    display: 'block',
    maxWidth: '100%',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase400,
    color: 'var(--accent)',
    ':hover': { color: 'var(--accent-strong)', textDecorationLine: 'none' },
    ':active': { color: tokens.colorBrandForegroundLinkPressed },
  },
});

/** 头部封面的边长，CSS 像素；内容卡窄于 760 时用 `DETAIL_COVER_NARROW` */
export const DETAIL_COVER = 400;
export const DETAIL_COVER_NARROW = 96;

/** 头部的封面框：没有图或图坏了时画占位。图由页面取，加载回调也交给页面；艺人的头像是圆的 */
export function DetailCoverFrame({
  size,
  width = size,
  src,
  round = false,
  onLoad,
  onError,
  children,
}: {
  /** 高度，缺省也是宽度 */
  readonly size: number;
  /** 宽度，视频画面按 16:9 给 */
  readonly width?: number;
  readonly src: string;
  readonly round?: boolean;
  readonly onLoad?: () => void;
  readonly onError?: () => void;
  /** 叠在图上的一层，如动态封面 */
  readonly children?: ReactNode;
}) {
  const Placeholder = round ? Person48Regular : AlbumIcon48;
  return (
    <div
      className={styles.cover}
      style={{ width, height: size }}
      data-round={round || undefined}
      data-detail-cover
    >
      {src ? (
        <FadeImage
          className={styles.image}
          src={src}
          alt=""
          draggable={false}
          onLoad={onLoad}
          onError={onError}
        />
      ) : (
        <Placeholder className={styles.placeholder} />
      )}
      {children}
    </div>
  );
}

/** 详情页的名字：一行放不下时逐档缩小字号，最小一档仍放不下才截断 */
export function DetailTitle({
  name,
  copy,
  mark,
}: {
  readonly name: string;
  /** 给了时单击名字复制它；键盘用「更多」菜单里的同名命令 */
  readonly copy?: ((text: string) => void) | null;
  /** 名字后面的标记，名字截断时照常显示 */
  readonly mark?: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const element = title.current;
    if (!element) return;
    const text = element.firstElementChild;
    const fit = () => {
      for (const size of ['hero', 'title1', 'title2']) {
        element.dataset.size = size;
        if (!text || text.scrollWidth <= text.clientWidth) break;
      }
    };
    fit();
    let width = element.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [name]);
  return (
    <h1 ref={title} className={styles.name} data-tip={name}>
      <span
        className={mergeClasses(styles.text, copy ? styles.copies : undefined)}
        onClick={copy ? () => copy(name) : undefined}
      >
        {name}
      </span>
      <TitleMarks>{mark}</TitleMarks>
    </h1>
  );
}

/** 名字下面的译名，只有一行，放不下时截断 */
export function DetailTranslation({ text }: { readonly text: string | null | undefined }) {
  const shown = useSubtitle(text);
  return (
    shown && (
      <p className={styles.translation} data-tip={shown} data-detail-translation>
        {shown}
      </p>
    )
  );
}

export interface DetailHeaderProps {
  readonly cover: ReactNode;
  readonly title: string;
  readonly mark?: ReactNode;
  /** 平台给的译名 */
  readonly translation?: string | null | undefined;
  /** 名字下面一行，如专辑艺人的链接 */
  readonly subtitle?: ReactNode;
  /** 介绍，见 `DetailIntro` */
  readonly intro?: ReactNode;
  readonly chips: readonly DetailChip[];
  /** 主操作键（播放），带 `action` 样式 */
  readonly play: ReactNode;
  /** 其余的键（随机播放、收藏、⋯），逐颗排在主操作键后面，各带 `key` 样式。「更多」菜单里有的命令不另设键 */
  readonly more: ReactNode;
  readonly narrow: boolean;
  /** 工具行左端是页签或标题字：与页头多隔一档，免得它读成页头的一部分 */
  readonly tabsBelow?: boolean;
  /** 给了时单击名字与没有去向的信息块复制上面的字 */
  readonly copy?: ((text: string) => void) | null;
}

/**
 * 详情页的头部骨架：封面在左，名字、名字下一行、介绍、信息块与动作键贴着封面底边；窄时封面缩小、与名字
 * 上沿对齐。名字一行放不下时逐档缩小字号，最小一档仍放不下才截断
 */
export function DetailHeader({
  cover,
  title,
  mark,
  translation,
  subtitle,
  intro,
  chips,
  play,
  more,
  narrow,
  tabsBelow = false,
  copy,
}: DetailHeaderProps) {
  return (
    <header
      className={styles.head}
      data-narrow={narrow || undefined}
      data-tabs-below={tabsBelow || undefined}
      data-detail-head
    >
      {cover}
      <div className={styles.identity} data-enter-parts>
        <DetailTitle name={title} copy={copy} mark={mark} />
        <DetailTranslation text={translation} />
        {subtitle}
        {intro}
        <div className={styles.facts} data-detail-facts data-enter-step="facts">
          <DetailChips chips={chips} copy={copy} />
        </div>
        <div className={styles.keys} data-enter-step="keys">
          {play}
          {more}
        </div>
      </div>
    </header>
  );
}
