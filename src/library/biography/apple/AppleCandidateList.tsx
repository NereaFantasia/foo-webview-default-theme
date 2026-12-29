import { Spinner } from '@fluentui/react-components';
import type { BiographyTranslate } from '../BiographyPanel.tsx';
import type { AppleCandidate } from './appleMatch.ts';
import styles from './AppleCandidateList.module.css';

function yearsOf(years: AppleCandidate['years']): string {
  if (!years) return '';
  return years[0] === years[1] ? String(years[0]) : `${years[0]}–${years[1]}`;
}

function albumsOf(candidate: AppleCandidate, t: BiographyTranslate): string {
  if (!candidate.albumCount) return '';
  return t(candidate.albumCount === 1 ? 'biography.appleAlbumOne' : 'biography.appleAlbumCount', {
    count: candidate.albumCount,
  });
}

/** 重合的专辑所属的名单：本地艺人是媒体库里的专辑，在线艺人是平台给的专辑 */
export type MatchSource = 'library' | 'platform';

/** 与名单重合的专辑：写第一张，多张时加「等 N 张」 */
function overlapOf(candidate: AppleCandidate, source: MatchSource, t: BiographyTranslate): string {
  const [first] = candidate.matched;
  if (!first) return '';
  if (source === 'platform')
    return candidate.matched.length > 1
      ? t('biography.platformMatchedMore', { album: first, count: candidate.matched.length })
      : t('biography.platformMatched', { album: first });
  return candidate.matched.length > 1
    ? t('biography.appleMatchedMore', { album: first, count: candidate.matched.length })
    : t('biography.appleMatched', { album: first });
}

export interface AppleCandidateListProps {
  readonly candidates: readonly AppleCandidate[];
  /** 正在存手选的那一位 */
  readonly busy: string | null;
  /** 手选没能保存的那一位 */
  readonly failed: string | null;
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
  /** 重合的专辑出自哪份名单，缺省是本地媒体库 */
  readonly matchSource?: MatchSource;
  readonly t: BiographyTranslate;
}

/**
 * 同名候选：一行一位，靠曲风、发行年份范围、专辑数与前几张专辑名认人，名单里也有的专辑另起一行。
 * 整行是按钮，点一下选中；认定器给的次序不在这里重排
 */
export function AppleCandidateList({
  candidates,
  busy,
  failed,
  disabled,
  onPick,
  matchSource = 'library',
  t,
}: AppleCandidateListProps) {
  // 几位都叫同一个名字时，名字帮不上辨认，改用曲风打头
  const sameName =
    candidates.length > 1 &&
    candidates.every((candidate) => candidate.name === candidates[0]?.name);
  return (
    <ul className={styles.list} data-apple-candidates>
      {candidates.map((candidate) => {
        const matched = overlapOf(candidate, matchSource, t);
        const lead = (sameName && candidate.genre) || candidate.name;
        const detail = [
          lead === candidate.name ? candidate.genre : '',
          yearsOf(candidate.years),
          albumsOf(candidate, t),
        ].filter(Boolean);
        return (
          <li key={candidate.id}>
            <button
              type="button"
              className={styles.row}
              disabled={disabled || !!busy}
              data-apple-candidate={candidate.id}
              onClick={() => onPick(candidate.id)}
            >
              <span className={styles.head}>
                <span className={styles.lead}>{lead}</span>
                {detail.map((text) => (
                  <span key={text}>{text}</span>
                ))}
                {busy === candidate.id && <Spinner size="extra-tiny" />}
              </span>
              {candidate.samples.length > 0 && (
                <span className={styles.samples} data-tip={candidate.samples.join('\n')}>
                  {candidate.samples.join(t('biography.separator'))}
                </span>
              )}
              {matched && <span className={styles.matched}>{matched}</span>}
            </button>
            {failed === candidate.id && (
              <span className={styles.failed} role="status">
                {t('biography.prefsFailed')}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
