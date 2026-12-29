import { Button, mergeClasses, Switch } from '@fluentui/react-components';
import {
  ArrowReset20Regular,
  ChevronDown16Regular,
  Dismiss20Regular,
  ReOrderDotsVertical16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { isOwnSlot, stepSlot } from '../../kit/listReorder.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { NoticeCard } from '../../kit/NoticeCard.tsx';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useListReorder } from '../../kit/useListReorder.ts';
import { useRetained } from '../../kit/useRetained.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { CURVE, DURATION_MS } from '../../motion/timing.ts';
import { focusOnOtherSurface } from '../../nav/surfaceFocus.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import { musicSourcesAtom } from '../../playback/musicStatus.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useHomeServices } from './homeContext.ts';
import { homeEmptyReason } from './homeEmptyReason.ts';
import { chartsAsCovers } from './homeOnline.ts';
import { homePageRowsAtom } from './homePageRows.ts';
import { HomeRowThumb } from './HomeRowThumb.tsx';
import {
  HOME_ALWAYS_SHOWN,
  HOME_ONLINE_SECTIONS,
  HOME_SECTIONS,
  homeLayoutAtom,
  isDefaultHomeLayout,
  placeHomeSection,
  resetHomeSections,
  setHomeLayout,
  showHomeSection,
  type HomeSection,
  type HomeSlot,
} from './homeSections.ts';
import styles from './HomeLayoutPanel.module.css';

const ROW = 'data-home-edit-row';
const rowIn = (list: HTMLElement | null, id: string) =>
  list?.querySelector<HTMLElement>(`[${ROW}="${id}"]`) ?? null;

/**
 * 拖着的一行跟着指针走，松手后滑到落点。返回按下时要调的函数，记下从哪里抓起。
 * 位移写在行内层上：外层留在原位，`useListReorder` 按外层的位置算插入位
 */
function useLiftedRow(scroller: RefObject<HTMLElement | null>, dragged: string | undefined) {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const grab = useRef({ pointer: 0, top: 0, scroll: 0 });
  const dropped = useRef<{ readonly id: string; readonly top: number } | null>(null);
  useLayoutEffect(() => {
    const area = scroller.current;
    const face = dragged && rowIn(area, dragged)?.firstElementChild;
    if (!dragged || !area || !(face instanceof HTMLElement)) return;
    const { pointer, top, scroll } = grab.current;
    let moved = 0;
    const follow = () => {
      face.style.translate = `0 ${moved + area.scrollTop - scroll}px`;
    };
    const move = (event: PointerEvent) => {
      moved = event.clientY - pointer;
      follow();
    };
    window.addEventListener('pointermove', move);
    area.addEventListener('scroll', follow);
    return () => {
      window.removeEventListener('pointermove', move);
      area.removeEventListener('scroll', follow);
      face.style.translate = '';
      dropped.current = { id: dragged, top: top + moved };
    };
  }, [scroller, dragged]);
  useLayoutEffect(() => {
    const from = dropped.current;
    dropped.current = null;
    const slot = from && rowIn(scroller.current, from.id);
    if (!from || !slot || reduced) return;
    const offset = from.top - slot.getBoundingClientRect().top;
    slot.firstElementChild?.animate(
      [
        { translate: `0 ${offset}px`, zIndex: 1 },
        { translate: '0 0', zIndex: 1 },
      ],
      { duration: DURATION_MS.fast, easing: CURVE.pointToPoint.timing },
    );
  }, [scroller, dragged, reduced]);
  return (event: ReactPointerEvent<HTMLElement>) => {
    grab.current = {
      pointer: event.clientY,
      top: event.currentTarget.getBoundingClientRect().top,
      scroll: scroller.current?.scrollTop ?? 0,
    };
  };
}

/** 指着的一项在页面上对应的行加上标记，由首页的样式画出 */
function useLitRows(section: HomeSection | null) {
  const elements = useAtomValueRawSync(homePageRowsAtom)?.elements;
  useEffect(() => {
    const rows = section ? (elements?.get(section) ?? []) : [];
    for (const row of rows) row.toggleAttribute('data-edit-lit', true);
    return () => {
      for (const row of rows) row.removeAttribute('data-edit-lit');
    };
  }, [section, elements]);
}

/**
 * 首页的编辑面板，借右侧卡的位置，首页在旁边照常显示。每行一项：拖动或在手柄上按 ↑ ↓ 调次序，开关控制是否显示，
 * 点名称时页面滚到那一行。没有内容的项收在底部，只能开关。改动立即生效并记下
 */
export function HomeLayoutPanel() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const store = useStore();
  const home = useHomeServices();
  const controls = useViewControlStyles();
  const keys = useNavKeyStyles();
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const layout = useAtomValueRawSync(homeLayoutAtom);
  // 面板退场时首页已经停止读取，仍照最后一次读到的画
  const page = useRetained(useAtomValueRawSync(homePageRowsAtom));
  const hasSources = useAtomValueRawSync(musicSourcesAtom);
  const source = useAtomValueRawSync(home.online.source);
  const platforms = useAtomValueRawSync(home.online.platforms);
  const charts = useAtomValueRawSync(home.online.charts);
  const statistics = useAtomValueRawSync(home.feed.state).available;
  const [lit, setLit] = useState<HomeSection | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  /** 恢复默认之前的摆法；之后又改过就不再能撤销 */
  const [undo, setUndo] = useState<readonly HomeSlot[] | null>(null);
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => root.current?.focus({ preventScroll: true }), []);

  // 没有在线音乐的来源时，在线的几行不列出；它们的开关与次序照旧记着
  const listed = hasSources
    ? layout
    : layout.filter((slot) => !HOME_ONLINE_SECTIONS.some((id) => id === slot.id));
  const isEmpty = ({ id, shown }: HomeSlot) =>
    shown && page !== undefined && !page.elements.has(id);
  const rows = listed.filter((slot) => !isEmpty(slot));
  const empty = listed.filter(isEmpty);

  const change = (apply: () => void) => {
    setUndo(null);
    apply();
  };
  /** 面板上的插入位 `slot` 换成全部行里的：插在同一行之前，末尾是面板上最后一行之后 */
  const place = (id: HomeSection, slot: number) => {
    const from = rows.findIndex((item) => item.id === id);
    if (from < 0 || isOwnSlot(from, slot)) return;
    const before = rows[slot];
    const last = rows[rows.length - 1];
    const at = before ? layout.indexOf(before) : last ? layout.indexOf(last) + 1 : 0;
    change(() => placeHomeSection(store, id, at));
  };
  const reorder = useListReorder({
    scroller: list,
    row: `[${ROW}]`,
    enabled: true,
    signature: rows.map((slot) => slot.id).join(' '),
    drop: (key, slot) => {
      const moved = rows.find((item) => item.id === key);
      if (moved) place(moved.id, slot);
    },
  });
  const { drag } = reorder;
  const from = drag ? rows.findIndex((slot) => slot.id === drag.key) : -1;
  /** 拖动时这一行往哪边让出一格 */
  const shiftOf = (at: number): 'up' | 'down' | undefined => {
    if (!drag || at === from) return undefined;
    if (at > from && at < drag.slot) return 'up';
    return at < from && at >= drag.slot ? 'down' : undefined;
  };
  const lift = useLiftedRow(list, drag?.key);
  useLitRows(rows[from]?.id ?? lit);

  // 挪动后手柄在 DOM 里换了位置，焦点会丢
  const refocus = useRef<HomeSection | null>(null);
  useLayoutEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id) rowIn(list.current, id)?.querySelector<HTMLElement>('[data-handle]')?.focus();
  }, [layout]);
  const moveByKey = (event: KeyboardEvent, at: number, id: HomeSection) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const slot = stepSlot(at, event.key === 'ArrowUp' ? -1 : 1, rows.length);
    if (slot === null) return;
    refocus.current = id;
    place(id, slot);
  };

  useCommand({
    id: 'home.edit.cancelDrag',
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () => drag !== null,
    run: reorder.cancel,
  });
  useCommand({
    id: 'home.edit.done',
    layer: 'overlay',
    keys: [{ key: 'Escape' }],
    enabled: () => !focusOnOtherSurface(root.current),
    run: () => home.edit(false),
  });

  const only = platforms.find((item) => item.platform === source);
  const nameOf = (id: HomeSection) => {
    if (id === 'shelves' && only?.personal.includes('shelves'))
      return platformName(t, only.platform);
    const label = HOME_SECTIONS.find((section) => section.id === id)?.label;
    return label ? t(label) : id;
  };
  const reasonOf = (id: HomeSection) => {
    const reason = homeEmptyReason(id, { source, platforms, statistics });
    if (!reason) return undefined;
    const { key, platform } = reason;
    return t(key, platform && { platform: platformName(t, platform) });
  };
  const thumbOf = (id: HomeSection) => (
    <HomeRowThumb
      section={id}
      covers={page?.covers.get(id)}
      chartCovers={charts.status === 'ready' && chartsAsCovers(charts.items)}
    />
  );
  const switchOf = ({ id, shown }: HomeSlot) =>
    id !== HOME_ALWAYS_SHOWN && (
      <Switch
        size="small"
        className={styles.switch}
        aria-label={nameOf(id)}
        checked={shown}
        onChange={(_, data) => change(() => showHomeSection(store, id, data.checked))}
      />
    );

  return (
    <section
      ref={root}
      className={styles.root}
      aria-label={t('home.edit')}
      tabIndex={-1}
      data-home-layout-panel
    >
      <header className={styles.head}>
        <h2>{t('home.edit')}</h2>
        <NavKeyTray>
          <Tooltip content={t('home.editReset')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={mergeClasses(controls.icon, keys.key)}
              icon={<ArrowReset20Regular />}
              disabledFocusable={isDefaultHomeLayout(layout)}
              onClick={() => {
                setUndo(layout);
                resetHomeSections(store);
              }}
            />
          </Tooltip>
          <Tooltip content={t('common.dismiss')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={mergeClasses(controls.icon, keys.key)}
              icon={<Dismiss20Regular />}
              onClick={() => home.edit(false)}
            />
          </Tooltip>
        </NavKeyTray>
      </header>
      <div ref={list} className={styles.content} data-dragging={drag ? true : undefined}>
        <div role="list" aria-label={t('home.editList')} className={styles.group}>
          {rows.map((slot, at) => {
            const { id, shown } = slot;
            const name = nameOf(id);
            const targets = page?.elements.get(id) ?? [];
            return (
              <div
                key={id}
                role="listitem"
                className={styles.slot}
                {...{ [ROW]: id }}
                onPointerEnter={() => setLit(id)}
                onPointerLeave={() => setLit(null)}
                onFocus={() => setLit(id)}
                onBlur={() => setLit(null)}
                onPointerDown={(event) => {
                  const { target } = event;
                  if (target instanceof Element && target.closest('.fui-Switch')) return;
                  lift(event);
                  reorder.press(event, id);
                }}
              >
                <div
                  className={styles.row}
                  data-off={!shown || undefined}
                  data-lifted={drag?.key === id || undefined}
                  data-shift={shiftOf(at)}
                >
                  <button
                    type="button"
                    className={styles.handle}
                    aria-label={t('home.editMove', { name })}
                    data-tip={t('home.editMove', { name })}
                    data-handle
                    onKeyDown={(event) => moveByKey(event, at, id)}
                  >
                    <ReOrderDotsVertical16Regular />
                  </button>
                  {targets.length ? (
                    <button
                      type="button"
                      className={styles.name}
                      data-press="parent"
                      onClick={() =>
                        targets[0]?.scrollIntoView({
                          block: 'start',
                          behavior: reduced ? 'auto' : 'smooth',
                        })
                      }
                    >
                      {thumbOf(id)}
                      <span className={styles.label}>{name}</span>
                      {targets.length > 1 && (
                        <span className={styles.note}>
                          {t(plural(targets.length, 'home.shelfCountOne', 'home.shelfCount'), {
                            count: targets.length,
                          })}
                        </span>
                      )}
                    </button>
                  ) : (
                    <span className={styles.name}>
                      {thumbOf(id)}
                      <span className={styles.label}>{name}</span>
                    </span>
                  )}
                  {switchOf(slot)}
                </div>
              </div>
            );
          })}
        </div>
        {empty.length > 0 && (
          <>
            <button
              type="button"
              className={styles.fold}
              aria-expanded={emptyOpen}
              onClick={() => setEmptyOpen(!emptyOpen)}
            >
              {t('home.emptyRows')}
              <span className={styles.note}>{empty.length}</span>
              <ChevronDown16Regular />
            </button>
            {emptyOpen && (
              <div role="list" aria-label={t('home.emptyRows')} className={styles.group}>
                {empty.map((slot) => (
                  <ReasonTooltip key={slot.id} reason={reasonOf(slot.id)}>
                    <div role="listitem" className={styles.slot} data-home-empty-row={slot.id}>
                      <div className={styles.row} data-off data-empty>
                        <span className={styles.name}>
                          {thumbOf(slot.id)}
                          <span className={styles.label}>{nameOf(slot.id)}</span>
                        </span>
                        {switchOf(slot)}
                      </div>
                    </div>
                  </ReasonTooltip>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {undo && (
        <NoticeCard
          className={styles.notice}
          role="status"
          intent="success"
          action={{ label: t('queue.undo'), run: () => change(() => setHomeLayout(store, undo)) }}
          onDismiss={() => setUndo(null)}
        >
          {t('home.editRestored')}
        </NoticeCard>
      )}
    </section>
  );
}
