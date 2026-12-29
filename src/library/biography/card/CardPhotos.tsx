import { Skeleton } from '@fluentui/react-components';
import {
  ChevronLeft16Regular,
  ChevronRight16Regular,
  Person48Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { Bone } from '../../../kit/Bone.tsx';
import { FadeImage } from '../../../kit/FadeImage.tsx';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import { onlineCoverUrl } from '../../../playback/onlineTracks.ts';
import { InfoAction } from '../../../track/info/InfoParts.tsx';
import { initials } from '../../../track/info/trackStaff.ts';
import type { BiographyPhotosService, BiographyPhotosState } from '../biographyPhotos.ts';
import { BiographyPhotoViewer } from '../BiographyPhotoViewer.tsx';
import styles from './CardPhotos.module.css';

/** 按这个边长向平台要头像，CSS 像素，约等于照片位置的最大宽度 */
const AVATAR_PIXELS = 320;

/**
 * 右侧卡艺人视图顶部的照片。悬停或键盘聚焦时显示左右键与张数，单击照片打开大图。读取期间保留照片的位置，
 * 读完仍没有照片时换成首字母
 */
export function CardPhotos({
  service,
  name,
  top,
  avatar,
  searching = false,
  preferred,
  onRetry,
}: {
  readonly service: BiographyPhotosService;
  readonly name: string;
  /** 大图从窗口顶边往下让出的高度，像素 */
  readonly top: number;
  /** 平台上的头像。没有照片时放在照片的位置，不能打开大图 */
  readonly avatar?: string | null;
  /** 身份认定、正文、艺术照与头像中还有未取完的 */
  readonly searching?: boolean;
  /** 设为头像的那张照片的键，没翻过照片时显示它 */
  readonly preferred?: string | undefined;
  readonly onRetry?: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const state = useAtomValueRawSync(service.state);
  const { artist, photos } = state;
  const [picked, setPicked] = useState({ artist, key: '' });
  const [open, setOpen] = useState(false);
  if (!artist) return null;
  const wanted = (picked.artist === artist && picked.key) || preferred;
  const index = Math.max(
    0,
    photos.findIndex((photo) => photo.key === wanted),
  );
  const photo = photos[index];
  const url =
    photo?.url ??
    (avatar ? onlineCoverUrl(avatar, AVATAR_PIXELS * (globalThis.devicePixelRatio || 1)) : '');
  const waiting = state.loading || !!state.onlineLoading || searching;
  const select = (at: number) => {
    const next = photos[at];
    if (next) setPicked({ artist, key: next.key });
  };
  const position = `${index + 1} / ${photos.length}`;
  return (
    <div className={styles.root} data-biography-photos>
      {url ? (
        <div className={styles.frame}>
          <div className={styles.photo} data-press-art>
            <PhotoLayers url={url} subject={artist} failed={t('biography.photoFailed')} />
            {photo && (
              <button
                type="button"
                className={styles.open}
                data-press="parent"
                aria-label={t('biography.openPhotos')}
                aria-description={
                  photos.length > 1 ? `${t('biography.photo')} ${position}` : undefined
                }
                onClick={() => setOpen(true)}
              />
            )}
          </div>
          {photos.length > 1 && (
            <>
              <Tooltip content={t('biography.previousPhoto')} relationship="label">
                <button
                  type="button"
                  className={`${styles.turn} ${styles.previous}`}
                  aria-disabled={index === 0}
                  onClick={() => select(index - 1)}
                >
                  <ChevronLeft16Regular />
                </button>
              </Tooltip>
              <Tooltip content={t('biography.nextPhoto')} relationship="label">
                <button
                  type="button"
                  className={`${styles.turn} ${styles.next}`}
                  aria-disabled={index === photos.length - 1}
                  onClick={() => select(index + 1)}
                >
                  <ChevronRight16Regular />
                </button>
              </Tooltip>
              <span className={styles.count} aria-hidden>
                {position}
              </span>
            </>
          )}
          {photo && (
            <BiographyPhotoViewer
              open={open}
              artist={name}
              photos={photos}
              index={index}
              top={top}
              t={t}
              onSelect={select}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
      ) : waiting ? (
        <Skeleton
          className={styles.photo}
          aria-label={t(state.loading ? 'biography.photosLoading' : 'biography.onlinePhotoLoading')}
        >
          <Bone flat height="100%" radius={0} />
        </Skeleton>
      ) : (
        <div className={styles.monogram} aria-hidden data-biography-monogram>
          {initials(name)}
        </div>
      )}
      {!url && !waiting && <PhotoProblem state={state} onRetry={onRetry ?? service.refresh} />}
    </div>
  );
}

/** 换照片时新图盖在旧图上淡入；换艺人时不保留上一位的照片 */
function PhotoLayers({
  url,
  subject,
  failed,
}: {
  readonly url: string;
  readonly subject: string;
  /** 照片加载失败时占位图标的名称 */
  readonly failed: string;
}) {
  const [layers, setLayers] = useState({ url, subject, under: '' });
  const [broken, setBroken] = useState('');
  if (layers.url !== url || layers.subject !== subject)
    setLayers({ url, subject, under: layers.subject === subject ? layers.url : '' });
  if (url === broken)
    return (
      <span className={styles.broken} role="img" aria-label={failed}>
        <Person48Regular aria-hidden />
      </span>
    );
  return (
    <>
      {layers.under && layers.under !== broken && <FadeImage src={layers.under} alt="" />}
      <FadeImage key={url} src={url} alt="" draggable={false} onError={() => setBroken(url)} />
    </>
  );
}

/** 一张照片也没有时，写明哪一步读取失败 */
function PhotoProblem({
  state,
  onRetry,
}: {
  readonly state: BiographyPhotosState;
  readonly onRetry: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { failed, onlineProblem, onlineProblemDetail } = state;
  if (!failed && !onlineProblem) return null;
  return (
    <div className={styles.problem} role="status">
      {failed && <span>{t('biography.photosFailed')}</span>}
      {onlineProblem && (
        <>
          <span>{t('biography.onlinePhotoFailed')}</span>
          <span>
            {t(
              onlineProblem === 'invalid' ? 'biography.photoInvalid' : `biography.${onlineProblem}`,
            )}
          </span>
        </>
      )}
      {onlineProblemDetail && <span>{onlineProblemDetail}</span>}
      <InfoAction onClick={onRetry}>{t('biography.retry')}</InfoAction>
    </div>
  );
}
