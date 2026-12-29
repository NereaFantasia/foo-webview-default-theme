import { ChevronRight16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type ReactNode } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { SegmentedTabs } from '../../kit/SegmentedTabs.tsx';
import type { MusicDiscoverArea } from '../../server/musicDiscover.ts';
import { RailPagerContext, type RailPager } from './HomeRail.tsx';
import { PlatformInline, type RowMark } from './HomeSourceMenu.tsx';
import { RowPager } from './RowPager.tsx';
import styles from './HomeRow.module.css';

/**
 * 首页的一行。给定 `onOpen` 时标题可点击，进入这一行对应的页面。`source` 是整行内容所在的平台，在标题后画它的标识；
 * `overline`、`subject` 与 `art` 用于按一张专辑推荐的行：标题改成小封面加两行字，上面是 `overline`，下面是专辑名。
 * `note` 是平台给这一行的题目，排在来源后，单行，放不下时省略。`extra` 紧跟在标题后，是换这一行内容的选项，如地区；`tail` 是标题行右端属于这一行自己的操作。行里的横排行放不下一屏时，标题行最右端出现翻页组
 */
export function HomeRow({
  section,
  title,
  onOpen,
  source,
  note,
  extra,
  tail,
  overline,
  subject,
  art,
  hideTitle = false,
  loading = false,
  children,
}: {
  /** 页面快照按它认回焦点所在的行，同一页里唯一 */
  readonly section: string;
  readonly title: string;
  readonly onOpen?: () => void;
  readonly source?: RowMark | undefined;
  readonly note?: string | null;
  readonly extra?: ReactNode;
  readonly tail?: ReactNode;
  readonly overline?: string;
  readonly subject?: string;
  readonly art?: ReactNode;
  /** 不显示标题行，标题只作为这一行的无障碍名称（横幅） */
  readonly hideTitle?: boolean;
  /** 里面放的是骨架：读屏据此知道这一行正在载入。占位的横排行没有可翻的内容，不显示翻页组 */
  readonly loading?: boolean;
  readonly children: ReactNode;
}) {
  const [pager, setPager] = useState<RailPager | null>(null);
  return (
    <section
      aria-label={title}
      aria-busy={loading || undefined}
      data-home-section={section}
      className={styles.row}
    >
      {!hideTitle && (
        <header className={styles.head} data-home-head>
          <h2>
            {onOpen ? (
              <button
                type="button"
                className={styles.title}
                data-about={subject === undefined ? undefined : true}
                aria-label={subject === undefined ? undefined : title}
                onClick={onOpen}
              >
                {art && (
                  <span className={styles.art} aria-hidden>
                    {art}
                  </span>
                )}
                {subject === undefined ? (
                  title
                ) : (
                  <span className={styles.stack}>
                    <span className={styles.overline}>{overline}</span>
                    <span className={styles.subject}>{subject}</span>
                  </span>
                )}
                <ChevronRight16Regular aria-hidden />
              </button>
            ) : (
              title
            )}
          </h2>
          {source && <PlatformInline mark={source} />}
          {note && (
            <span className={styles.note} data-tip={note}>
              {note}
            </span>
          )}
          {extra}
          {tail && <div className={styles.tail}>{tail}</div>}
          {pager && !loading && <RowPager pager={pager} />}
        </header>
      )}
      <RailPagerContext value={hideTitle ? null : setPager}>{children}</RailPagerContext>
    </section>
  );
}

const AREA_LABELS: Readonly<Record<MusicDiscoverArea, MessageKey>> = {
  all: 'home.area.all',
  zh: 'home.area.zh',
  ea: 'home.area.ea',
  jp: 'home.area.jp',
  kr: 'home.area.kr',
};

/** 标题后的地区选择；没有两个以上地区可选时不出 */
export function HomeAreaTabs({
  label,
  areas,
  value,
  onChange,
}: {
  /** 这一组的无障碍名称，如「新歌速递的地区」 */
  readonly label: string;
  readonly areas: readonly MusicDiscoverArea[];
  readonly value: MusicDiscoverArea;
  onChange(area: MusicDiscoverArea): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  if (areas.length < 2) return null;
  return (
    <SegmentedTabs
      label={label}
      value={value}
      options={areas.map((area) => ({ value: area, label: t(AREA_LABELS[area]) }))}
      onChange={onChange}
    />
  );
}
