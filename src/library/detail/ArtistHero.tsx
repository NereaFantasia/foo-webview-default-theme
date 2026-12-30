import { Button, Spinner } from '@fluentui/react-components';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowShuffle24Regular,
  ImageMultiple24Regular,
  MoreHorizontal24Regular,
  Person48Regular,
  Play20Filled,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import {
  DETAIL_COVER_NARROW,
  DetailTitle,
  DetailTranslation,
  useDetailHeaderStyles,
} from './DetailHeader.tsx';
import styles from './ArtistHero.module.css';

/** 常规宽度下的圆形头像直径（CSS 像素）；窄屏时与专辑详情页保持一致缩至 96px */
const AVATAR = 240;

/** 艺术字图片信息：包含图片地址与用于占位排版的原始宽高 */
export interface ArtistHeroLogo {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

export interface ArtistHeroProps {
  readonly name: string;
  /** 平台给的译名 */
  readonly translation?: string | undefined;
  /** 艺术字图片配置：深色方案且加载成功时代替文本艺人名（文本名仍在 DOM 中）；浅色方案或加载失败时回退至文本艺人名 */
  readonly logo?: ArtistHeroLogo;
  readonly narrow: boolean;
  /** 完成宽高比测量且已就绪的头像；测量中或加载失败时为 undefined */
  readonly shown?: { readonly url: string; readonly shape: 'round' | 'rect' };
  /** 头部宽幅图已就绪标记：开启时隐藏圆形头像，由外框背景层统一绘制图像 */
  readonly wide: boolean;
  /** 照片检索中标记：头像区域展示加载动画 */
  readonly loading: boolean;
  /** 存在可用照片：头像与照片按钮允许交互 */
  readonly canOpenPhotos: boolean;
  /** 打开照片查看器：点圆形头像；头像让位给宽幅图或横幅时，改由右下角的「照片」键打开。不传则没有这枚键 */
  readonly onOpenPhotos?: () => void;
  /** 照片数据源拉取中：「照片」键展示加载旋转指示器，加载期间若已有照片仍允许点击浏览 */
  readonly photosLoading?: boolean;
  readonly playable: boolean;
  readonly onPlay: () => unknown;
  readonly onShuffle: () => void;
  readonly onMenu: (x: number, y: number) => void;
  /** 起播按钮的文案与图标；默认为「播放」 */
  readonly playLabel?: string;
  readonly playIcon?: ReactElement;
  /** 随机播放与「更多」之间的附加键 */
  readonly extra?: ReactNode;
  /** 未检索到照片且未处于加载中时的占位内容，默认为人形图标 */
  readonly placeholder?: ReactNode;
  /** 挂载在头部容器内的覆盖层，例如照片查看器 */
  readonly children?: ReactNode;
}

/**
 * 艺人页头部区域：
 * - 铺满内容卡片，左下角沉底展示艺人名与动作键，统计与合作艺人归入下方的关于区域
 * - 右下角默认展示圆形头像并向内预留间距；照片检索中展示加载指示器；照片测量宽高比后，方形照片在头像内淡入，非方形照片渲染为扩展横幅且头像淡出保留占位；检索完毕无照片、失败或合辑时展示占位图标
 * - 存在宽幅艺术照时铺满头部背景，隐藏圆形头像；背景图由外框层（`ArtistHeroImage`）绘制，本组件负责高度计算与交互区域让位
 */
export function ArtistHero(props: ArtistHeroProps) {
  const { name, narrow, shown, wide, loading, canOpenPhotos, onOpenPhotos } = props;
  const keys = useDetailHeaderStyles();
  const t = useAtomValueRawSync(translateAtom);
  // 数据源拉取期间按钮展示旋转加载，完成后恢复图标；已有照片时支持随时点击查看
  const photosPending = !!props.photosLoading;
  const photosLabel = t(photosPending && !canOpenPhotos ? 'artists.loading' : 'biography.photos');
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  // 图片加载成功后才展示艺术字；加载中、失败或浅色模式下均渲染文本艺人名，避免白屏闪烁
  const [loadedLogo, setLoadedLogo] = useState<string | null>(null);
  const logo = props.logo;
  const useLogo = !!logo && scheme === 'dark';
  const logoShown = useLogo && loadedLogo === logo.src;
  // 宽幅艺术照铺满头部且不展示圆形头像；非方形照片转为扩展横幅且圆形头像淡出保留占位；方形照片展示于圆形头像中
  const banner = !wide && shown?.shape === 'rect';
  const size = narrow ? DETAIL_COVER_NARROW : AVATAR;
  const state = shown || wide ? 'ready' : loading ? 'loading' : 'empty';
  return (
    <div
      className={styles.hero}
      style={{ '--artist-avatar': `${size}px` } as CSSProperties}
      data-artist-header
      data-shape={wide ? 'wide' : banner ? 'rect' : 'round'}
      data-narrow={narrow || undefined}
    >
      {banner && shown && (
        <span className={styles.media} aria-hidden>
          <FadeImage className={styles.backdrop} src={shown.url} alt="" draggable={false} />
          <FadeImage
            className={styles.contained}
            src={shown.url}
            alt=""
            draggable={false}
            data-artist-photo-foreground
          />
        </span>
      )}
      <button
        type="button"
        className={styles.avatar}
        style={{ width: size, height: size }}
        disabled={!canOpenPhotos}
        inert={banner || wide}
        data-away={banner || wide || undefined}
        data-detail-cover
        data-round
        aria-label={t('biography.openPhotos')}
        data-artist-photo-state={state}
        onClick={onOpenPhotos}
      >
        {loading
          ? !shown && !wide && <Spinner size="small" aria-label={t('artists.loading')} />
          : (props.placeholder ?? <Person48Regular className={styles.placeholder} />)}
        {!wide && shown?.shape === 'round' && (
          <FadeImage
            className={styles.photo}
            src={shown.url}
            alt={name}
            draggable={false}
            data-artist-photo-foreground
          />
        )}
      </button>
      <div className={styles.identity} data-enter-parts>
        <div className={styles.title}>
          {useLogo && (
            <img
              key={logo.src}
              className={styles.logo}
              src={logo.src}
              alt={name}
              width={logo.width}
              height={logo.height}
              draggable={false}
              hidden={!logoShown}
              data-artist-logo={logoShown ? 'shown' : 'loading'}
              onLoad={() => setLoadedLogo(logo.src)}
              onError={() => setLoadedLogo(null)}
            />
          )}
          {/* 文本艺人名保留在 DOM 中供搜索与无障碍读取；展示艺术字时通过 aria-hidden 避免屏幕阅读器重复朗读 */}
          <div
            className={logoShown ? styles.nameHidden : undefined}
            aria-hidden={logoShown || undefined}
          >
            <DetailTitle name={name} />
            <DetailTranslation text={props.translation} />
          </div>
        </div>
        <div className={styles.actions} data-enter-step="keys">
          <PrimaryPlayButton
            raised
            className={keys.action}
            shape="circular"
            icon={props.playIcon ?? <Play20Filled />}
            disabled={!props.playable}
            onClick={props.onPlay}
          >
            {props.playLabel ?? t('artists.play')}
          </PrimaryPlayButton>
          <Tooltip content={t('artists.shuffle')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={keys.key}
              icon={<ArrowShuffle24Regular />}
              aria-label={t('artists.shuffle')}
              disabled={!props.playable}
              onClick={props.onShuffle}
            />
          </Tooltip>
          {props.extra}
          <Tooltip content={t('common.more')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={keys.key}
              icon={<MoreHorizontal24Regular />}
              aria-label={t('common.more')}
              data-key-shell
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                props.onMenu(box.left, box.bottom);
              }}
            />
          </Tooltip>
          {onOpenPhotos && (wide || banner) && (
            <Tooltip content={photosLabel} relationship="label">
              <Button
                appearance="subtle"
                shape="circular"
                className={keys.key}
                icon={
                  photosPending ? <Spinner size="tiny" aria-hidden /> : <ImageMultiple24Regular />
                }
                aria-label={photosLabel}
                disabled={!canOpenPhotos}
                aria-busy={photosPending || undefined}
                data-artist-photos={photosPending ? 'loading' : canOpenPhotos ? 'ready' : 'empty'}
                onClick={onOpenPhotos}
              />
            </Tooltip>
          )}
        </div>
      </div>
      {props.children}
    </div>
  );
}
