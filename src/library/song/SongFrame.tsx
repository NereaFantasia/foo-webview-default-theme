import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useState, type ReactNode } from 'react';
import { CoverTheme } from '../../covers/CoverTheme.tsx';
import { translateAtom } from '../../i18n/locale.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { InfoCopyContext } from '../../track/info/InfoCopy.tsx';
import { InfoBars, InfoSections } from '../../track/info/InfoParts.tsx';
import type { TrackInfoService } from '../../track/info/trackInfo.ts';
import { DetailFrame } from '../detail/DetailFrame.tsx';
import type { SongParts } from './songSession.ts';
import styles from './SongPage.module.css';

/** 读取期间两栏各行占位的宽度，百分比 */
const WAITING_MAIN = [24, 58, 42, 66, 50, 38, 62, 46];
const WAITING_SIDE = [32, 100, 100, 72, 32, 100, 86, 100];

const SLOT = createSnapshotSlot<{ readonly top: number }>({
  name: 'song',
  codec: {
    encode: ({ top }) => top,
    decode: (value) => (typeof value === 'number' ? { top: value } : undefined),
  },
});

/** 制作名单收起时显示的人数 */
export const STAFF_SHOWN = 12;

const NOTICES = {
  missing: 'song.missing',
  gone: 'song.gone',
  offline: 'song.offline',
} as const;

/** 本地与在线曲目共用的页面骨架：页头下面宽时两栏，`main` 在左、`side` 在右 */
export function SongFrame({
  title,
  cover,
  session,
  header,
  notice,
  overlay,
  main,
  side,
}: {
  readonly title: string;
  /** 光晕与取色用的封面 */
  readonly cover: string;
  readonly session: Pick<SongParts, 'phase' | 'settled'> & {
    readonly online: boolean;
    readonly info: Pick<TrackInfoService, 'copy'>;
  };
  header(narrow: boolean): ReactNode;
  /** 页头下面的提示条 */
  readonly notice?: ReactNode;
  readonly overlay: ReactNode;
  readonly main: ReactNode;
  readonly side: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const phase = useAtomValueRawSync(session.phase);
  const settled = useAtomValueRawSync(session.settled);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState<boolean | null>(null);
  usePageSnapshot(
    SLOT,
    {
      capture: () => ({ top: scroller?.scrollTop ?? 0 }),
      restore: ({ top }) => scroller?.scrollTo(0, top),
    },
    scroller !== null && narrow !== null && settled,
  );
  const { info } = session;
  const copy = useCallback((text: string) => void info.copy(text), [info]);
  const failure = phase === 'missing' && session.online ? 'gone' : phase;
  return (
    <InfoCopyContext value={copy}>
      <CoverTheme url={cover} reuse>
        <DetailFrame
          label={title || t('place.song')}
          page="song"
          glow={cover !== ''}
          intro={
            <>
              {header(narrow === true)}
              {failure !== 'ready' && failure !== 'loading' && (
                <PageNotice intent="warning" data-song-notice={phase}>
                  {t(NOTICES[failure])}
                </PageNotice>
              )}
              {notice}
            </>
          }
          overlay={overlay}
          onScroller={setScroller}
          onNarrow={setNarrow}
        >
          {phase === 'ready' && (
            <div className={styles.frame}>
              <InfoSections
                className={styles.body}
                data-song-body
                data-settled={settled || undefined}
              >
                <div className={styles.main}>{main}</div>
                <div className={styles.side}>{side}</div>
              </InfoSections>
            </div>
          )}
          {phase === 'loading' && session.online && (
            <div className={styles.frame}>
              <div className={styles.body}>
                <div className={styles.main}>
                  <InfoBars
                    className={styles.waiting}
                    widths={WAITING_MAIN}
                    label={t('album.loading')}
                  />
                </div>
                <div className={styles.side}>
                  <InfoBars className={styles.waiting} widths={WAITING_SIDE} />
                </div>
              </div>
            </div>
          )}
        </DetailFrame>
      </CoverTheme>
    </InfoCopyContext>
  );
}
