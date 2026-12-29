import { useAtomValueRawSync } from 'jotai/react';
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { SongSheet } from '../song/SongSheet.tsx';
import styles from './DetailIntro.module.css';

/** 按空行与换行把介绍分段 */
export const introParagraphs = (text: string): readonly string[] =>
  text.split(/\n+/).filter((line) => line.trim());

export interface DetailIntroProps {
  /** 全文，一项一段 */
  readonly paragraphs: readonly ReactNode[];
  /** 平台给的一句话写法，没有时为 null */
  readonly summary?: string | null;
  /** 专辑、歌单或艺人的名字，写在全文上面 */
  readonly name: string;
  /** 名字下面的一行，如专辑艺人或曲风；没有时为空串 */
  readonly credit: string;
  readonly cover: string;
  /** 封面是艺人头像，裁成圆形 */
  readonly round?: boolean;
  /** 没有一句话写法时露出的正文行数 */
  readonly lines?: number;
  /** 在窄栏里，字小一号 */
  readonly compact?: boolean;
  /** 全文末尾的一行，如出处 */
  readonly foot?: ReactNode;
  /** 正文的语言 */
  readonly lang?: string | undefined;
}

/**
 * 专辑、歌单与艺人的介绍：平台给了一句话的写法就写它，没有时写正文的前几行。
 * 还有没写出来的内容时末尾有「更多」，点开在对话框里读全文
 */
export function DetailIntro({
  paragraphs,
  summary = null,
  name,
  credit,
  cover,
  round = false,
  lines = 2,
  compact = false,
  foot,
  lang,
}: DetailIntroProps) {
  const t = useAtomValueRawSync(translateAtom);
  const clamp = useRef<HTMLParagraphElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [open, setOpen] = useState(false);
  // 正文换了而露出的行数没变时，尺寸监听不会触发，所以每次提交后都量一遍
  const measure = () => {
    const element = clamp.current;
    if (element) setOverflow(!summary && element.scrollHeight > element.clientHeight + 1);
  };
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const element = clamp.current;
    if (!element) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  const more = (summary !== null || overflow) && (
    <button
      type="button"
      className={styles.more}
      data-press="off"
      aria-label={t('detail.descriptionMore')}
      data-detail-description-more
      onClick={() => setOpen(true)}
    >
      {t('detail.more')}
    </button>
  );
  return (
    <div
      className={styles.root}
      style={{ '--intro-lines': lines } as CSSProperties}
      data-compact={compact || undefined}
      data-detail-description
    >
      <p
        ref={clamp}
        className={styles.text}
        lang={summary === null ? lang : undefined}
        data-clamped={summary === null || undefined}
        data-cut={overflow || undefined}
      >
        {summary ??
          paragraphs.map((paragraph, at) => (
            <Fragment key={at}>
              {at > 0 && ' '}
              {paragraph}
            </Fragment>
          ))}
        {summary !== null && more}
      </p>
      {summary === null && more}
      {open && (
        <SongSheet
          name="intro"
          reading
          title={
            <span className={styles.head}>
              {cover && (
                <FadeImage
                  className={styles.cover}
                  src={cover}
                  alt=""
                  draggable={false}
                  data-round={round || undefined}
                />
              )}
              <span className={styles.names}>
                <span className={styles.name}>{name}</span>
                {credit && <span className={styles.credit}>{credit}</span>}
              </span>
            </span>
          }
          t={t}
          onClose={() => setOpen(false)}
        >
          <div className={styles.reading} lang={lang} data-detail-description-full>
            {summary && <p className={styles.lead}>{summary}</p>}
            {paragraphs.map((paragraph, at) => (
              <p key={at}>{paragraph}</p>
            ))}
            {foot && <div className={styles.foot}>{foot}</div>}
          </div>
        </SongSheet>
      )}
    </div>
  );
}
