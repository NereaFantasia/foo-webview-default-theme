import { Button, mergeClasses } from '@fluentui/react-components';
import { Search20Regular } from '@fluentui/react-icons';
import { createSnapshotSlot } from '../../nav/historyStack.ts';
import { mainHistoryAtom } from '../../nav/navHistory.ts';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { viewSwitch } from '../../motion/pageTransition.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { steadyLegs } from '../../motion/steadyText.ts';
import { stepEnter } from '../../motion/stepTransition.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { useKeyTrayVarStyles } from '../../theme/keyTray.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { QueueList } from '../../playback/queue/QueueList.tsx';
import { QueueTools } from '../../playback/queue/QueueTools.tsx';
import { HistoryFind } from '../../playback/queue/review/HistoryFind.tsx';
import { QueueHistory } from '../../playback/queue/review/QueueHistory.tsx';
import { useQueueHistory } from '../../playback/queue/review/useQueueHistory.ts';
import styles from './RightCard.module.css';
import {
  RightCardBiographyContext,
  RightCardInformationContext,
  RightCardLentContext,
  RightCardLyricsContext,
  useRightCard,
  useRightCardSnapshot,
} from './rightCardContext.ts';
import { LyricsPreviewContext, useLyricsPreview } from './lyrics/useLyricsPreview.ts';
import { RightCardBackKey, RightCardHeading } from './RightCardHeading.tsx';
import { RightCardNavigation } from './RightCardNavigation.tsx';

const SNAPSHOT = createSnapshotSlot<{
  scroll: number;
  focusedRow: string | null;
}>();

/** `lent` 为真时画借用这个位置的面板，否则画四页 */
export function RightCard({ lent }: { readonly lent: boolean }) {
  const keyVars = useKeyTrayVarStyles()[useAtomValueRawSync(colorSchemeAtom)];
  const panel = useContext(RightCardLentContext);
  if (!lent) return <RightCardPages />;
  return (
    <div className={mergeClasses(styles.lent, keyVars)} data-right-card data-right-card-lent>
      {panel}
    </div>
  );
}

/**
 * 换页的入口是标题栏或导航行里的四个键。
 * 播放历史是队列页的下一级，换页历史里单独一条，页头固定在内容区上方
 */
function RightCardPages() {
  const t = useAtomValueRawSync(translateAtom);
  const { card } = useRightCard();
  const keyVars = useKeyTrayVarStyles()[useAtomValueRawSync(colorSchemeAtom)];
  const biography = useContext(RightCardBiographyContext);
  const information = useContext(RightCardInformationContext);
  const lyrics = useContext(RightCardLyricsContext);
  const { page } = useAtomValueRawSync(card.view).prefs;
  const preview = useLyricsPreview(page === 'lyrics');
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  // 沉浸视图盖在主窗上时，它的队列页独占读取窗口，这里的队列不去抢
  const covered = useAtomValueRawSync(mainHistoryAtom).place.id === 'nowPlaying';
  const content = useRef<HTMLDivElement>(null);
  const { entry, arrival, place, previous, next } = useAtomValueRawSync(card.navigation);
  // 信息页里换一首曲目也是一条记录，过渡由信息页自己做
  const origin = arrival?.direction === 'forward' ? previous : next;
  const sameInfo = place.id === 'info' && origin?.id === 'info';
  const inHistory = page === 'queue' && place.id === 'queueHistory';
  // 要查找的词随历史记录走，重新打开播放历史时是空的
  const [find, setFind] = useState({ entry, text: '' });
  const query = find.entry === entry ? find.text : '';
  // 各页共用一个滚动区。换页时先回到最上面，随后再恢复这一页离开时的位置；队列页自己置顶
  useLayoutEffect(() => {
    if (content.current && place.id !== 'queue') content.current.scrollTop = 0;
  }, [entry, place.id]);
  useRightCardSnapshot(
    SNAPSHOT,
    {
      capture: () => ({
        scroll: content.current?.scrollTop ?? 0,
        focusedRow:
          document.activeElement instanceof HTMLElement
            ? (document.activeElement.closest<HTMLElement>('[data-queue-row]')?.dataset.queueRow ??
              null)
            : null,
      }),
      restore: (snapshot) => {
        if (!content.current) return;
        content.current.scrollTop = snapshot.scroll;
        const row = [...content.current.querySelectorAll<HTMLElement>('[data-queue-row]')].find(
          (element) => element.dataset.queueRow === snapshot.focusedRow,
        );
        row?.focus({ preventScroll: true });
      },
    },
    page !== 'lyrics',
  );
  useLayoutEffect(() => {
    if (arrival && document.activeElement === document.body)
      preview.root.current?.focus({ preventScroll: true });
    const element = content.current;
    if (!arrival || !element || sameInfo) return;
    const motion =
      arrival.kind === 'step'
        ? stepEnter(arrival.direction, reduced)
        : steadyLegs(element, viewSwitch(reduced));
    const animations = motion.map((item) => element.animate(item.keyframes, item.options));
    return () => animations.forEach((animation) => animation.cancel());
  }, [entry, arrival, sameInfo, reduced, preview.root]);
  return (
    <section
      ref={preview.root}
      className={mergeClasses(styles.root, keyVars)}
      aria-label={t('rightCard.region')}
      data-right-card
      data-lyrics-preview={page === 'lyrics' || undefined}
      data-controls-visible={preview.visible || undefined}
      data-lyrics-scrollbars={preview.scrollbarsVisible || undefined}
      tabIndex={page === 'lyrics' ? 0 : -1}
      onScrollCapture={preview.scroll}
      onPointerMove={preview.pointer}
      onPointerEnter={preview.pointer}
      onPointerDown={preview.pointer}
      onPointerLeave={preview.pointerLeave}
      onFocusCapture={preview.focus}
      onBlurCapture={preview.blur}
    >
      <RightCardNavigation scope={preview.root} />
      {inHistory && <HistoryHeading query={query} onQuery={(text) => setFind({ entry, text })} />}
      {page === 'queue' && !inHistory && (
        <div className={styles.tools}>
          <QueueTools onHistory={() => card.history.navigate({ id: 'queueHistory' })} />
        </div>
      )}
      <div ref={content} className={styles.content} data-page={page}>
        {inHistory ? (
          <QueueHistory
            query={query}
            onBack={() => {
              if (!card.history.back()) card.history.replace({ id: 'queue' });
            }}
          />
        ) : (
          page === 'queue' && <QueueList showCurrent showAutoplay={false} active={!covered} />
        )}
        {page === 'bio' && biography}
        {page === 'info' && information}
        {page === 'lyrics' && (
          <LyricsPreviewContext value={{ visible: preview.visible, pin: preview.pin }}>
            {lyrics}
          </LyricsPreviewContext>
        )}
      </div>
    </section>
  );
}

/** 播放历史的页头：返回键与查找键一行，位置同队列页顶上的键；下面是标题与首数。查找键点开换成查找框 */
function HistoryHeading({
  query,
  onQuery,
}: {
  readonly query: string;
  onQuery(query: string): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const { length } = useQueueHistory(query);
  const controls = useViewControlStyles();
  const keys = useNavKeyStyles();
  const [finding, setFinding] = useState(query !== '');
  // 点查找键与按 Esc 时，换上来的控件接焦点；点到别处收起时焦点留在点中的地方
  const [handover, setHandover] = useState(false);
  const swap = (open: boolean, focus: boolean) => {
    setFinding(open);
    setHandover(focus);
  };
  const findKey = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (handover && !finding) findKey.current?.focus({ preventScroll: true });
  }, [finding, handover]);
  return (
    <div className={styles.heading}>
      <div className={styles.tools}>
        <RightCardBackKey home="queue" />
        {finding ? (
          <div
            className={styles.find}
            onBlur={(event) => {
              if (query === '' && !event.currentTarget.contains(event.relatedTarget))
                swap(false, false);
            }}
          >
            <HistoryFind
              query={query}
              onQuery={onQuery}
              takeFocus={handover}
              onLeave={() => swap(false, true)}
            />
          </div>
        ) : (
          <NavKeyTray round>
            <Tooltip content={t('albumDetail.find')} relationship="label">
              <Button
                appearance="subtle"
                shape="circular"
                className={mergeClasses(controls.icon, keys.round)}
                icon={<Search20Regular />}
                ref={findKey}
                onClick={() => swap(true, true)}
              />
            </Tooltip>
          </NavKeyTray>
        )}
      </div>
      <div className={styles.title}>
        <RightCardHeading
          title={t('queue.review.title')}
          note={
            length > 0
              ? t(plural(length, 'queue.countOne', 'queue.count'), { count: length })
              : undefined
          }
        />
      </div>
    </div>
  );
}
