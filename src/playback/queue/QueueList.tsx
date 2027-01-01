import { Portal } from '@fluentui/react-components';
import { MusicNote2Play20Regular } from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { useService } from '../../kit/useService.ts';
import { useStableCallback } from '../../kit/useStableCallback.ts';
import { useQueueStateMotion } from './useQueueStateMotion.ts';
import { queueUndoAtom } from './queueActions.ts';
import { QueueMenu, type QueueMenuProps, type QueueMenuTarget } from './QueueMenu.tsx';
import { pathOf } from './queueMenu.ts';
import { QueueEarlier, queueHome, useQueuePin } from './QueueEarlier.tsx';
import { QueueAutoplay } from './QueueAutoplay.tsx';
import { QueueEnd } from './QueueEnd.tsx';
import { QueueNotice } from './QueueNotice.tsx';
import { QueueQueuedRows } from './QueueQueuedRows.tsx';
import styles from './QueueList.module.css';
import { QueueRow, QueueRowPreview, type RowPoint } from './QueueRow.tsx';
import { queueKey } from './queueServices.ts';
import { queueViewAtom } from './queueState.ts';
import { upCurrentAtom, upEarlierAtom, upListAtom } from './upNext.ts';
import { useQueueDrag } from './useQueueDrag.ts';
import { useQueueDrop } from './useQueueDrop.ts';
import { rowElement, useQueueKeys } from './useQueueKeys.ts';
import { useQueueList, type QueueListRow } from './useQueueList.ts';
import { QueueUpcoming } from './QueueUpcoming.tsx';
import {
  DEFAULT_QUEUE_ROW_HEIGHT,
  QueueRowHeightContext,
  useQueueRowHeight,
} from './queueRowHeight.ts';
import { useQueueViewport } from './useQueueViewport.ts';
import { useUpNextEdit } from './useUpNextEdit.ts';

interface QueueVariables extends CSSProperties {
  '--queue-row-height': string;
  '--queue-earlier': string;
  '--queue-above-head': string;
}

export interface QueueListProps {
  /** 画不画排在当前曲目之前的那几行，缺省画 */
  readonly showEarlier?: boolean;
  /** 画不画正在播的这一首：已播那段的末行，排在后面几段之前；缺省不画 */
  readonly showCurrent?: boolean;
  /** 一行的高度，CSS 像素，缺省 `DEFAULT_QUEUE_ROW_HEIGHT`；各段的虚拟滚动与行高都按它走 */
  readonly rowHeight?: number;
  /**
   * 外框给的外观变量（`--queue-card-bg`、`--queue-head-height` 等，清单见 QueueRow、QueueList 的样式）。写在列表根与拖动副本上：
   * 副本挂在浮层里，取不到外框上的变量。不传就是平铺的行，右侧卡这样
   */
  readonly variables?: Readonly<Record<`--${string}`, string>>;
  /**
   * 缺省为真。「接下来」与「前面的曲目」向来源读行的窗口各只有一份，同一时刻只服务一个在看的列表：另一个列表盖在这一个
   * 上面时传假，它既不去读行，也不占窗口；变回真时重新读自己的那一段
   */
  readonly active?: boolean;
  /** 列表末尾出不出「自动播放」开关，缺省出。列表外面另有开关时不出 */
  readonly showAutoplay?: boolean;
  /** 画在「接下来」节头右侧的键，其中有「自动播放」开关；有这个节头时，列表末尾不再出开关 */
  readonly headTools?: ReactNode;
  /** 行菜单的画法，缺省画在页面里。窗口比菜单小时换成由宿主弹出的 */
  readonly menu?: ComponentType<QueueMenuProps>;
}

/**
 * 播放队列的列表。「已加入队列」一段是 foobar2000 的插播队列；后面推得出曲目时出「接下来」
 * 一段，节头写它们来自哪里，点了去来源。两段的行都能拖动调顺序、能移除，「接下来」只在来自播放序列时可改
 * （`useUpNextEdit`），撤销两段共用一步。推算不出下一首时，「接下来」这一段改为列出整个队列，标出正在播放的那一行。
 * 播放到最后一首时显示 `QueueEnd`，没有可列的列表时写「播放队列为空」。末尾是「自动播放」开关（`QueueAutoplay`）。命令失败、清空或从「接下来」移除之后，
 * 底部出一条提示，后两种带「撤销」。正在播的这一首在来源列表里前面的那几行排在最上面，置顶时大多滚在视口外
 * （`QueueEarlier`）
 *
 * 宿主的约定：根元素的父元素是滚动容器
 */
export function QueueList({ rowHeight = DEFAULT_QUEUE_ROW_HEIGHT, ...page }: QueueListProps) {
  return (
    <QueueRowHeightContext value={rowHeight}>
      <QueueListPage {...page} />
    </QueueRowHeightContext>
  );
}

const ignore = () => {};

/**
 * 正在播的这一行画哪一首：跟已播段、「接下来」同一份快照（`upCurrentAtom`），三处同一帧换；同一首时取播放服务的那份，
 * 评分等改动跟得上。没有快照时（前面那一段不出现）直接用播放服务的
 */
function shownCurrent(playing: Track | null, listed: Track | null): Track | null {
  if (!listed) return playing;
  return playing?.handle === listed.handle && playing.subsong === listed.subsong ? playing : listed;
}

/** 按下主键时让这一行拿到焦点：菜单键与 Shift+F10 在它上面开菜单 */
const focusOnPress = (event: PointerEvent<HTMLDivElement>) => {
  if (event.button === 0) event.currentTarget.focus({ preventScroll: true });
};

function QueueListPage({
  showEarlier = true,
  showCurrent = false,
  variables: appearance,
  active = true,
  showAutoplay = true,
  headTools,
  menu: Menu = QueueMenu,
}: Omit<QueueListProps, 'rowHeight'>) {
  const rowHeight = useQueueRowHeight();
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const services = useService(queueKey);
  const { actions, commands } = services;
  const currentTrack = shownCurrent(
    useAtomValueRawSync(services.deps.current),
    useAtomValueRawSync(upCurrentAtom),
  );
  const view = useAtomValueRawSync(queueViewAtom);
  const upNext = useAtomValueRawSync(upListAtom);
  const earlierView = useAtomValueRawSync(upEarlierAtom);
  const earlierCount = showEarlier ? earlierView.total : 0;
  const undo = useAtomValueRawSync(queueUndoAtom);
  const list = useQueueList();
  const root = useRef<HTMLDivElement>(null);
  const earlier = useRef<HTMLDivElement>(null);
  const home = useCallback(() => {
    const scroller = root.current?.parentElement;
    return scroller ? queueHome(scroller) : 0;
  }, []);
  // 为真时跟着回到置顶（`useQueuePin`），「接下来」的阅读锚点这时不管
  const follow = useRef(true);
  const pin = useCallback(() => {
    follow.current = true;
  }, []);
  const following = useCallback(() => follow.current, []);
  const viewport = useQueueViewport(root, list, home, following, active);
  useQueuePin({
    block: earlier,
    follow,
    total: earlierCount,
    source: upNext.list?.guid ?? null,
    current: currentTrack,
  });
  // 声明在 useQueueViewport 之后：同一次提交里阅读锚点先补滚动，补位再量位置
  useQueueStateMotion(root, viewport.placed);
  // 正在播的这一行与「已加入队列」一共多高，写成 `--queue-above-head`
  const plain = useRef<HTMLDivElement>(null);
  const currentShown = showCurrent && !!currentTrack;
  const hasUpNext = upNext.total > 0;
  const [aboveHead, setAboveHead] = useState(0);
  useLayoutEffect(() => {
    const section = plain.current?.querySelector<HTMLElement>('[data-queue-section="upnext"]');
    setAboveHead(section && plain.current ? section.offsetTop - plain.current.offsetTop : 0);
  }, [currentShown, list.queued.length, hasUpNext, rowHeight]);
  const queuedList = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<QueueMenuTarget | null>(null);
  const [failed, setFailed] = useState(0);
  const menuRequest = useRef(0);
  const menuVersion = useRef(0);
  // 来源改变后，未完成的菜单读取不能重新打开旧选区
  useLayoutEffect(
    () => () => {
      menuRequest.current++;
    },
    [upNext.version],
  );

  const positions = new Set(viewport.visible.map((item) => list.queued.length + item.index + 1));
  const shownRows = list.upNext.filter((row) => positions.has(row.number));

  const perform = (command: () => Promise<boolean>) => {
    void command().then((done) => {
      if (!done) setFailed((count) => count + 1);
    });
  };
  const play = (row: QueueListRow) => {
    pin();
    if (row.kind === 'queued') perform(() => actions.playNow(row.key));
    else if (!upNext.refreshing && upNext.list && row.row !== null) {
      const { guid } = upNext.list;
      const at = row.row;
      perform(() => commands.playFrom(guid, at, row.track.handle));
    }
  };
  const openMenu = (key: string, at: RowPoint) => {
    const anchor = list.rowOf(key);
    if (!anchor) return;
    holding.current = true;
    const mine = ++menuRequest.current;
    setMenu(null);
    const version = upNext.version;
    void list.menuTargets(key).then((rows) => {
      if (mine !== menuRequest.current) return;
      if (!rows?.length) {
        setFailed((count) => count + 1);
        return;
      }
      menuVersion.current = version;
      setMenu({ at, rows, anchor });
      void services.menu.prepare(rows.map((row) => pathOf(row.track)));
    });
  };
  const openCurrentMenu = (track: Track, at: RowPoint) => {
    menuRequest.current++;
    const anchor = {
      key: `current:${track.handle}`,
      kind: 'current' as const,
      number: 0,
      track,
      row: null,
    };
    setMenu({
      at,
      anchor,
      rows: [anchor],
      play: () => {
        pin();
        perform(() => commands.playHandle(track.handle));
      },
    });
    void services.menu.prepare([pathOf(track)]);
  };
  const keys = (rows: readonly QueueListRow[]) => rows.map((row) => row.key);

  // 焦点在队列页里（含从这里开的菜单）时为真。焦点所在的那一行被移除、播掉时浏览器不发失焦，焦点落到
  // body 上；这时把它交给停在原位置上的那一行，不让键盘用户从头找起
  const holding = useRef(false);
  useLayoutEffect(() => {
    if (!holding.current || menu !== null) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      if (!root.current?.contains(active)) holding.current = false;
      return;
    }
    const target = list.current ? rowElement(list.current) : null;
    (target ?? root.current)?.focus({ preventScroll: true });
  });

  const { drag, onPointerDown } = useQueueDrag({
    list: queuedList,
    rows: list.queued,
    count: list.queued.length,
    rowHeight,
    indexOf: (key) => list.queued.findIndex((row) => row.key === key),
    lift: (key) => {
      const picked = list.queuedTargets();
      if (picked.some((row) => row.key === key)) return picked;
      list.activate(key, { ctrl: false, shift: false });
      const row = list.rowOf(key);
      return row ? [row] : [];
    },
    drop: (moved, at) => {
      const done = actions.move(moved, list.queued[at]?.key ?? null);
      perform(() => done);
      return done;
    },
    click: (key, event) =>
      list.activate(key, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey }),
  });
  const upEdit = useUpNextEdit(list, viewport.element, perform);
  useQueueDrop({ root, queued: queuedList, upcoming: viewport.element, rowHeight });
  const lifting = drag ?? upEdit.drag;
  useQueueKeys({
    root,
    list,
    navigate: viewport.navigate,
    total: list.queued.length + viewport.total,
    play,
    remove: (rows) => perform(() => actions.remove(keys(rows))),
    shift: (rows, delta) => perform(() => actions.shift(keys(rows), delta)),
    upNext: upEdit.keys,
    menu: openMenu,
    undo: () => {
      if (undo.canUndo) perform(() => actions.undo());
    },
    redo: () => {
      if (undo.canRedo) perform(() => actions.redo());
    },
  });

  const firstKey = list.queued[0]?.key ?? shownRows[0]?.key ?? null;
  const tabKey =
    list.current && [...list.queued, ...shownRows].some((row) => row.key === list.current)
      ? list.current
      : firstKey;
  // 行是 `memo` 的，回调引用不变才挡得住滚动时整屏重画
  const rowPointerDown = useStableCallback(onPointerDown);
  const upPointerDown = useStableCallback(upEdit.onPointerDown);
  const rowPlay = useStableCallback((key: string) => {
    const target = list.rowOf(key);
    if (target) play(target);
  });
  const rowMenu = useStableCallback(openMenu);
  const rowFocus = useStableCallback((key: string) => list.setCurrent(key));
  const currentPlay = useStableCallback(() => {
    if (!currentTrack) return;
    pin();
    perform(() => commands.playHandle(currentTrack.handle));
  });
  const currentMenu = useStableCallback((_: string, at: RowPoint) => {
    if (currentTrack) openCurrentMenu(currentTrack, at);
  });
  const currentRow = showCurrent && currentTrack && (
    <div role="listbox" aria-label={t('rightCard.following')} data-queue-current>
      <QueueRow
        kind="current"
        rowKey={`current:${currentTrack.handle}`}
        track={currentTrack}
        selected={false}
        current={false}
        lifted={false}
        onPointerDown={focusOnPress}
        onPlay={currentPlay}
        onMenu={currentMenu}
        onFocus={ignore}
      />
    </div>
  );
  const rowOf = (row: QueueListRow) => (
    <QueueRow
      key={row.key}
      kind={row.kind}
      rowKey={row.key}
      track={row.track}
      selected={list.isSelected(row)}
      current={tabKey === row.key}
      lifted={upEdit.drag?.lifted.has(row.key) ?? false}
      movable={upEdit.editable}
      playing={row.row !== null && row.row === upNext.whole?.playing}
      edge={row.number === list.queued.length + upNext.total ? 'end' : undefined}
      onPointerDown={upPointerDown}
      onPlay={rowPlay}
      onMenu={rowMenu}
      onFocus={rowFocus}
    />
  );

  const queuedCountText = t(plural(list.queued.length, 'queue.countOne', 'queue.count'), {
    count: list.queued.length,
  });
  const empty = !upNext.refreshing && list.rows.length === 0 && upNext.total === 0;
  // 列表还在、只是后面没有曲目了
  const ended = empty && view.status === 'ready' && upNext.list !== null && !upNext.whole;
  const variables: QueueVariables = {
    ...appearance,
    // 正在播的这一行紧接在已播的最后一行下面
    ...(currentRow ? { '--queue-earlier-pad': '0px' } : {}),
    '--queue-row-height': `${rowHeight}px`,
    '--queue-earlier':
      earlierCount > 0
        ? `calc(${earlierCount * rowHeight}px + var(--queue-earlier-pad, var(--spacingVerticalS)))`
        : '0px',
    '--queue-above-head': `${aboveHead}px`,
  };
  const content = (
    <>
      {currentRow}
      {ended && <QueueEnd track={currentTrack} autoplay={showAutoplay} />}
      {empty && !ended && view.status !== 'connecting' && (
        <div className={styles.empty} data-queue-empty>
          <MusicNote2Play20Regular className={styles.emptyIcon} />
          <span>{view.status === 'failed' ? t('queue.failed') : t('queue.empty')}</span>
        </div>
      )}
      {list.queued.length > 0 && (
        <section className={styles.section} data-queue-section="queued">
          <div className={styles.head} data-queue-head="queued">
            <span className={styles.label}>
              {t('queue.section')}
              <span className={styles.count}>{queuedCountText}</span>
            </span>
          </div>
          <div
            ref={queuedList}
            className={styles.list}
            role="listbox"
            aria-multiselectable
            aria-label={t('queue.list')}
          >
            <QueueQueuedRows
              rows={list.queued}
              selected={list.queuedSelected}
              tabKey={tabKey}
              lifted={drag?.lifted}
              onPointerDown={rowPointerDown}
              onPlay={rowPlay}
              onMenu={rowMenu}
              onFocus={rowFocus}
            />
          </div>
        </section>
      )}
      <QueueUpcoming list={list} viewport={viewport} rowOf={rowOf} tools={headTools} />
      {!ended && showAutoplay && !(headTools && upNext.total > 0) && <QueueAutoplay />}
      {lifting && (
        <Portal>
          <div
            className={styles.ghost}
            style={{
              ...variables,
              left: lifting.ghostX,
              top: lifting.ghostY,
              width: lifting.width,
            }}
            data-queue-drag-preview
            aria-hidden
          >
            <QueueRowPreview track={lifting.grabbed.track} />
          </div>
        </Portal>
      )}
      <QueueNotice
        notice={undo.notice}
        failed={failed}
        onUndo={() => perform(() => actions.undo())}
        onDismiss={() => actions.dismissNotice()}
      />
      <Menu
        target={menu}
        isCurrent={() =>
          menu?.anchor.kind === 'current'
            ? !!currentTrack &&
              currentTrack.handle === menu.anchor.track.handle &&
              currentTrack.path === menu.anchor.track.path &&
              currentTrack.subsong === menu.anchor.track.subsong
            : menu?.anchor.kind === 'upnext'
              ? !upNext.refreshing && menuVersion.current === upNext.version
              : (menu?.rows.every((row) => list.rowOf(row.key)) ?? false)
        }
        perform={perform}
        onPlay={pin}
        onClose={() => {
          menuRequest.current++;
          setMenu(null);
        }}
      />
    </>
  );
  return (
    <div
      ref={root}
      className={styles.root}
      style={variables}
      data-queue-page
      data-queue-cards={appearance ? '' : undefined}
      tabIndex={tabKey ? -1 : 0}
      onFocus={() => {
        holding.current = true;
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        const menuOpen = menu !== null;
        if (!menuOpen && !(next instanceof Node && root.current?.contains(next))) {
          holding.current = false;
        }
      }}
    >
      <div ref={plain} className={styles.plain}>
        {content}
      </div>
      {showEarlier && (
        <QueueEarlier
          root={root}
          block={earlier}
          perform={perform}
          onPlay={pin}
          active={active}
          menu={Menu}
        />
      )}
    </div>
  );
}
