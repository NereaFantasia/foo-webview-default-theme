import { Button, Spinner } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import styles from './OnlineMore.module.css';

/** 末尾离视口下沿这么近时就算到底，单位像素 */
const NEAR_BOTTOM_PX = 280;

/**
 * 在线分页列表的触底加载，供搜索结果与在线播放列表共用。`more` 为假时不渲染；续页失败时给「重试」键
 *
 * `trigger` 定什么时候取下一页：
 * - `visible`：末尾一到视口附近就取，取完仍在视口附近就接着取，同时留「更多」键
 * - `scroll`：在末尾附近往下滚一次才取一页，不画「更多」键。列表短到撑不满视口时，取完不会自己接着取
 */
export function OnlineMore({
  more,
  loadingMore,
  moreFailed,
  scroller,
  trigger = 'visible',
  onMore,
}: {
  readonly more: boolean;
  readonly loadingMore: boolean;
  readonly moreFailed: boolean;
  readonly scroller: HTMLElement | null;
  readonly trigger?: 'visible' | 'scroll';
  onMore(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const sentinel = useRef<HTMLDivElement>(null);
  const latest = useRef(onMore);
  useLayoutEffect(() => {
    latest.current = onMore;
  });
  useEffect(() => {
    const target = sentinel.current;
    if (!target || !scroller || !more || loadingMore || moreFailed) return;
    if (trigger === 'visible') {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) latest.current();
        },
        { root: scroller, rootMargin: `0px 0px ${NEAR_BOTTOM_PX}px 0px` },
      );
      observer.observe(target);
      return () => observer.disconnect();
    }
    const near = () =>
      target.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom + NEAR_BOTTOM_PX;
    // 列表撑不满视口时滚不动，没有 scroll 事件；往下转滚轮也算
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY > 0 && near()) latest.current();
    };
    const onScroll = () => {
      if (near()) latest.current();
    };
    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('scroll', onScroll);
    };
  }, [scroller, more, loadingMore, moreFailed, trigger]);
  if (!more) return null;
  return (
    <div ref={sentinel} className={styles.more} data-online-more>
      {loadingMore ? (
        <Spinner size="tiny" aria-label={t('album.loading')} />
      ) : moreFailed || trigger === 'visible' ? (
        <Button className={viewControls.field} onClick={onMore}>
          {t(moreFailed ? 'album.retry' : 'search.more')}
        </Button>
      ) : null}
    </div>
  );
}
