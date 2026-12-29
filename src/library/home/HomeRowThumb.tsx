import type { CSSProperties } from 'react';
import type { HomeSection } from './homeSections.ts';
import styles from './HomeRowThumb.module.css';

type Form = 'quick' | 'tall' | 'tile' | 'track' | 'rank' | 'stats';

const FORMS: Readonly<Record<HomeSection, Form>> = {
  quick: 'quick',
  'recent-played': 'tile',
  'for-you': 'tall',
  shelves: 'tile',
  'album-picks': 'tile',
  style: 'track',
  radar: 'tile',
  because: 'track',
  added: 'tile',
  gems: 'track',
  'daily-picks': 'tile',
  channels: 'tall',
  'artist-new': 'tile',
  'new-tracks': 'track',
  charts: 'rank',
  'most-played': 'rank',
  'on-this-day': 'tile',
  overview: 'stats',
};
/** 各版式画几块 */
const PARTS: Readonly<Record<Form, number>> = {
  quick: 4,
  tall: 3,
  tile: 3,
  track: 4,
  rank: 2,
  stats: 4,
};

/** 首页一行的缩略图：按这一行在页面上的版式画几块，填进它的封面；没有封面的块是素底 */
export function HomeRowThumb({
  section,
  covers = [],
  chartCovers = false,
}: {
  readonly section: HomeSection;
  readonly covers?: readonly string[] | undefined;
  /** 榜单此刻画成封面图块，见 `chartsAsCovers` */
  readonly chartCovers?: boolean;
}) {
  const form = section === 'charts' && chartCovers ? 'tile' : FORMS[section];
  return (
    <span className={styles.thumb} data-form={form} aria-hidden>
      {Array.from({ length: PARTS[form] }, (_, at) => {
        const cover = covers[at];
        const style: CSSProperties = cover
          ? { backgroundImage: `url(${JSON.stringify(cover)})` }
          : {};
        return (
          <span key={at} className={styles.part}>
            <span className={styles.art} style={style} />
            <span className={styles.line} />
          </span>
        );
      })}
    </span>
  );
}
