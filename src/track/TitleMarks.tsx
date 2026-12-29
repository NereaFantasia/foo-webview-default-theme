import { Link, makeStyles } from '@fluentui/react-components';
import { MicOff16Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement, ReactNode } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { Tooltip } from '../kit/Tooltip.tsx';
import type { FavoriteKind } from '../server/musicFavorites.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import { downloadedPathsAtom } from './download/service.ts';
import { sourceMark } from './download/tags.ts';
import { FavoriteGlyph } from './FavoriteGlyph.tsx';
import { useFavorite } from './useFavorite.ts';
import styles from './TitleMarks.module.css';

/**
 * 标题后面的一组标记，中线对准标题里大写字母的中线。外层用弹性布局与 `align-items: baseline`，字号与标题相同；
 * 没有标记时不占位置
 */
export function TitleMarks({ children }: { readonly children: ReactNode }) {
  return <span className={styles.marks}>{children}</span>;
}

/** 平台标为儿童不宜 */
export function ExplicitMark() {
  const label = useAtomValueRawSync(translateAtom)('online.explicit');
  return (
    <span className={styles.mark} role="img" aria-label={label} data-tip={label} data-explicit>
      <svg className={styles.glyph} viewBox="0 0 14 14" aria-hidden>
        <path
          fillRule="evenodd"
          d="M3 0h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3V3a3 3 0 0 1 3-3Zm1.75 3.25v7.5h4.75v-1.4H6.35V7.65h2.8v-1.4h-2.8v-1.6H9.5v-1.4Z"
        />
      </svg>
    </span>
  );
}

/** 平台标为纯音乐，即没有人声歌词内容 */
export function InstrumentalMark() {
  const label = useAtomValueRawSync(translateAtom)('song.instrumental');
  return (
    <span
      className={styles.mark}
      role="img"
      aria-label={label}
      data-tip={label}
      data-instrumental-mark
    >
      <MicOff16Filled className={styles.glyph} aria-hidden />
    </span>
  );
}

/** 在线曲目已下载、文件还在，与 `ExplicitMark` 同高同画法；没有下载时不出 */
export function DownloadedMark({ track }: { readonly track: MusicRef }) {
  const label = useAtomValueRawSync(translateAtom)('download.saved');
  const saved = useAtomValueRawSync(downloadedPathsAtom).has(sourceMark(track));
  if (!saved) return null;
  return (
    <span className={styles.mark} role="img" aria-label={label} data-tip={label} data-downloaded>
      <svg className={styles.glyph} viewBox="1 1 14 14" aria-hidden>
        <path d="M1 8a7 7 0 1 0 14 0A7 7 0 0 0 1 8m6.8 3.46-.15-.1-2.5-2.5a.5.5 0 1 1 .7-.71L7.5 9.79V5a.5.5 0 0 1 1 0v4.8l1.65-1.65a.5.5 0 0 1 .7.7l-2.5 2.5a.5.5 0 0 1-.54.11" />
      </svg>
    </span>
  );
}

/** 名字与它后面的标记排一行：名字放不下时截断，标记留着。没有标记时就是名字本身 */
export function Marked({
  mark,
  children,
}: {
  readonly mark?: ReactNode;
  readonly children: ReactElement;
}) {
  return mark ? (
    <span className={styles.line}>
      {children}
      {mark}
    </span>
  ) : (
    children
  );
}

/** 在 Apple 账号里喜爱了的对象，名字后跟一颗星，与 Apple 一致。别的平台与本地收藏不出 */
export function FavoriteStarMark(props: {
  readonly kind: FavoriteKind;
  readonly target: MusicRef;
}) {
  return props.target.platform === 'am' ? <AppleStar {...props} /> : null;
}

function AppleStar({ kind, target }: { readonly kind: FavoriteKind; readonly target: MusicRef }) {
  const label = useAtomValueRawSync(translateAtom)('appleFavorite.on');
  const favorite = useFavorite(kind, target, null);
  if (!favorite.star || !favorite.on) return null;
  return (
    <span className={styles.mark} role="img" aria-label={label} data-tip={label} data-favorite-mark>
      <FavoriteGlyph favorite={favorite} size={16} className={styles.glyph} />
    </span>
  );
}

/** 「MV」的字样，与 `ExplicitMark` 同高同画法 */
export function MvGlyph() {
  return (
    <svg className={styles.glyph} viewBox="0 0 21 14" aria-hidden>
      <path
        fillRule="evenodd"
        d="M3 0h15a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3V3a3 3 0 0 1 3-3Zm.6 10.75v-7.5h1.7L7 7.1l1.7-3.85h1.7v7.5H9V6.1L7.6 9.3H6.4L5 6.1v4.65Zm7.4-7.5h1.55l1.6 5.4 1.6-5.4h1.55l-2.4 7.5h-1.5Z"
      />
    </svg>
  );
}

/** 只表示有 MV，不能点；读屏用户经曲目菜单的「播放 MV」得知 */
export function MvMark() {
  return (
    <span className={styles.mark} data-mv-mark>
      <MvGlyph />
    </span>
  );
}

const useMvKeyStyles = makeStyles({
  key: {
    display: 'inline-flex',
    flex: 'none',
    color: 'var(--text-muted)',
    ':hover': { color: 'var(--text-primary)' },
  },
});

/**
 * 曲名后的「播放 MV」键，只有图形，名字在悬停提示与无障碍名称里。同行里的链接一样不进 Tab 顺序，
 * 键盘从曲目菜单的「播放 MV」进；点它不选中、不起播这一行
 */
export function MvKey({ onPlay }: { onPlay(): void }) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useMvKeyStyles();
  return (
    <Tooltip content={t('online.playMv')} relationship="label">
      <Link
        as="span"
        appearance="subtle"
        className={classes.key}
        tabIndex={-1}
        data-online-mv
        onClick={(event) => {
          event.stopPropagation();
          onPlay();
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <MvGlyph />
      </Link>
    </Tooltip>
  );
}
