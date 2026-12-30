import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  makeStyles,
  MenuItemCheckbox,
  MenuList,
  MenuTrigger,
  mergeClasses,
  Spinner,
  Title2,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  Checkmark20Regular,
  ChevronDown16Regular,
  Eye16Regular,
  EyeOff16Regular,
  Pause20Regular,
  RecordStop20Regular,
  Search20Regular,
  Tag48Regular,
  TagEdit16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { albumArtistOf } from '../../host/libraryContract.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { ContextMenu } from '../../kit/context-menu/ContextMenu.tsx';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { ProgressBar } from '../../kit/ProgressBar.tsx';
import { useService } from '../../kit/useService.ts';
import { Dialog, Menu } from '../../motion/Surfaces.tsx';
import { useRowMotion } from '../../motion/useRowMotion.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { musicComponentsKey } from '../../playback/musicComponents.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { CategoryTabs } from '../search/SearchCategoryTabs.tsx';
import { SearchResultList } from '../search/SearchResultList.tsx';
import { useTabsTier } from '../search/useTabsTier.ts';
import { albumBatchKey, type BatchResult } from './albumBatch.ts';
import { FIELD_LABELS } from './albumFields.ts';
import { BATCH_FIELDS } from './albumGaps.ts';
import { albumInfoKey, findsAlbums } from './albumInfo.ts';
import { BATCH_GROUPS, type BatchGroup, type BatchItem } from './batchItems.ts';
import styles from './BatchPage.module.css';
import { BatchHeader, BatchRow } from './BatchRow.tsx';
import { failureText } from './failureText.ts';
import { FilesNotice } from './FilesNotice.tsx';
import { MODULES, originName } from './originName.ts';

const useStyles = makeStyles({ tool: { minWidth: 'auto' } });

/** 高度与样式表的 `.row` 一致 */
const CELL = { width: null, height: 56, stretch: true } as const;
const keyOf = (item: BatchItem) => item.key;
const opensOnEnter = () => false;
/** 「补全内容」键与查找进度的文字要占的宽度，像素。没有在查找时也留着，开始查找时页签不会收成下拉 */
const TOOLS_WIDTH = { labelled: 210, icons: 210 };
/** 分类页签的各项 */
const FILTERS = ['all', 'ready', 'confirm', 'none', 'done'] as const;
type BatchFilter = (typeof FILTERS)[number];

const SLOT = createSnapshotSlot<{ readonly filter: BatchFilter; readonly top: number }>({
  name: 'album-batch',
  codec: {
    encode: ({ filter, top }) => [filter, top],
    decode(value) {
      if (!Array.isArray(value)) return undefined;
      const [name, top] = value as readonly unknown[];
      const filter = FILTERS.find((item) => item === name);
      return filter && typeof top === 'number' ? { filter, top } : undefined;
    },
  },
});

const RESULT_TEXT: Readonly<Record<BatchResult['kind'], readonly [MessageKey, MessageKey]>> = {
  write: ['albumBatch.resultOne', 'albumBatch.result'],
  undo: ['albumBatch.undoneOne', 'albumBatch.undone'],
};

/** 批量补全专辑信息：查到的内容填在各行空着的字段里，勾选后一起写入，拿不准的逐张核对 */
export function BatchPage() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const controls = useViewControlStyles();
  const classes = useStyles();
  const service = useService(albumBatchKey);
  const single = useService(albumInfoKey);
  const components = useService(musicComponentsKey);
  const music = useAtomValueRawSync(useService(musicStatusKey).state);
  const { phase, items, fields, run, looking, progress, stopped, job, result } =
    useAtomValueRawSync(service.state);
  useEffect(() => service.want(), [service]);

  const lists = useMemo(() => {
    const all = Object.fromEntries(
      BATCH_GROUPS.map((group): [BatchGroup, BatchItem[]] => [group, []]),
    ) as Record<BatchGroup, BatchItem[]>;
    for (const item of items) all[item.group].push(item);
    return all;
  }, [items]);
  const [filter, setFilter] = useState<BatchFilter>('all');
  const rows = filter === 'all' ? items : lists[filter];

  const { tier, row, tabs } = useTabsTier(TOOLS_WIDTH);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    readonly at: TablePoint;
    readonly items: readonly BatchItem[];
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [restoreTop, setRestoreTop] = useState<number | null>(null);
  usePageSnapshot(
    SLOT,
    {
      capture: () => ({ filter, top: scroller?.scrollTop ?? 0 }),
      restore: (snapshot) => {
        setFilter(snapshot.filter);
        setRestoreTop(snapshot.top);
      },
    },
    scroller !== null && phase !== 'loading',
  );
  useLayoutEffect(() => {
    if (restoreTop === null || !scroller) return;
    scroller.scrollTop = restoreTop;
    setRestoreTop(null);
  }, [restoreTop, scroller]);

  useViewSwitch({ current: scroller }, filter, () => restoreTop !== null);
  const page = useRef<HTMLElement>(null);
  useRowMotion(page);

  const count = (value: number, one: MessageKey, other: MessageKey) =>
    t(plural(value, one, other), { count: value });
  const missing = items.filter(({ gaps, written }) =>
    BATCH_FIELDS.some((field) => gaps[field] && !written.has(field)),
  ).length;
  const picked = items.filter(({ on }) => on);
  const tracks = picked.reduce((sum, { album }) => sum + album.trackCount, 0);
  // 关闭确认框的过程中文字不变
  const [asked, setAsked] = useState({ albums: 0, tracks: 0 });
  const tickable = job === null;
  const onToggle = useCallback(
    (item: BatchItem, on: boolean) => service.toggle([item.key], on),
    [service],
  );
  /** 待核对的一张从它开始依次核对，其余的只看这一张 */
  const open = (item: BatchItem) => {
    const queue = item.group === 'confirm' ? lists.confirm : [item];
    single.openAll(
      queue.map(({ album }) => album),
      queue.indexOf(item),
    );
  };
  const keysOf = (list: readonly BatchItem[]) => list.map(keyOf);

  const target = menu?.items ?? [];
  const [only] = target;
  const entries: readonly ContextMenuEntry[] = [
    ...(target.length === 1 && only
      ? [
          {
            kind: 'command' as const,
            id: 'open',
            label: t('albumBatch.open'),
            icon: <TagEdit16Regular />,
            onSelect: () => open(only),
          },
        ]
      : []),
    {
      kind: 'command',
      id: 'again',
      label: t('albumBatch.again'),
      icon: <ArrowClockwise16Regular />,
      onSelect: () => service.again(keysOf(target)),
    },
    target.length > 0 && target.every(({ outcome }) => outcome === 'ignored')
      ? {
          kind: 'command',
          id: 'unignore',
          label: t('albumBatch.unignore'),
          icon: <Eye16Regular />,
          onSelect: () => service.ignore(keysOf(target), false),
        }
      : {
          kind: 'command',
          id: 'ignore',
          label: t('albumBatch.ignore'),
          icon: <EyeOff16Regular />,
          onSelect: () => service.ignore(keysOf(target), true),
        },
  ];

  const canLook = progress.total > progress.done;
  const lacksModule =
    music.status === 'ready' && !findsAlbums(music.music, 'wy') && !hidden && phase === 'ready';
  const failures = result?.failures;

  return (
    <section
      ref={page}
      className={styles.page}
      data-page="album-batch"
      aria-label={t('albumInfo.title')}
    >
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <div className={styles.titles}>
            <Title2 as="h1" className={styles.title}>
              {t('albumInfo.title')}
            </Title2>
            {phase === 'ready' && (
              <span className={styles.subtitle}>
                {missing
                  ? count(missing, 'albumBatch.missingOne', 'albumBatch.missing')
                  : t('albumBatch.complete')}
              </span>
            )}
          </div>
          <div className={styles.actions}>
            <PrimaryPlayButton
              raised
              shape="circular"
              icon={<Checkmark20Regular />}
              disabled={!picked.length || job !== null}
              data-batch-write
              onClick={() => {
                setAsked({ albums: picked.length, tracks });
                setConfirming(true);
              }}
            >
              {job
                ? t(job.kind === 'write' ? 'albumBatch.writing' : 'albumBatch.undoing', {
                    done: job.done + 1,
                    total: job.total,
                  })
                : picked.length
                  ? count(picked.length, 'albumBatch.writeOne', 'albumBatch.write')
                  : t('albumBatch.writeNone')}
            </PrimaryPlayButton>
            {job?.kind === 'write' && (
              <Button
                appearance="subtle"
                className={controls.icon}
                icon={<RecordStop20Regular />}
                onClick={service.stopWriting}
              >
                {t('albumBatch.stop')}
              </Button>
            )}
            {run === 'running' ? (
              <Button
                appearance="subtle"
                className={controls.icon}
                icon={<Pause20Regular />}
                onClick={service.pause}
              >
                {t('albumBatch.pause')}
              </Button>
            ) : (
              canLook && (
                <Button
                  appearance="subtle"
                  className={controls.icon}
                  icon={<Search20Regular />}
                  data-batch-start
                  onClick={service.start}
                >
                  {t(run === 'paused' ? 'albumBatch.resume' : 'albumBatch.start')}
                </Button>
              )
            )}
          </div>
        </div>
        <div ref={row} className={styles.tools} data-tier={tier}>
          <CategoryTabs<BatchFilter>
            category={filter}
            label={t('albumBatch.end')}
            narrow={tier === 'narrow'}
            measure={tabs}
            options={FILTERS.map((value) => ({
              value,
              label: t(`albumBatch.group.${value}`),
              count: value === 'all' ? items.length : lists[value].length,
            }))}
            onChoose={(next) => {
              setFilter(next);
              scroller?.scrollTo(0, 0);
            }}
          />
          {run !== 'idle' && progress.total > 0 && (
            <div className={styles.progress}>
              <span>
                {t('albumBatch.progress', { done: progress.done, total: progress.total })}
              </span>
              <ProgressBar
                value={progress.done}
                max={progress.total}
                aria-label={t('albumBatch.looking')}
              />
              {run === 'running' && progress.minutes !== null && progress.minutes > 0 && (
                <span>
                  {count(progress.minutes, 'albumBatch.minutesOne', 'albumBatch.minutes')}
                </span>
              )}
            </div>
          )}
          <Menu
            persistOnItemClick
            checkedValues={{ fields: [...fields] }}
            onCheckedValueChange={(_, { checkedItems }) =>
              service.setFields(BATCH_FIELDS.filter((field) => checkedItems.includes(field)))
            }
          >
            <MenuTrigger disableButtonEnhancement>
              <Button
                appearance="subtle"
                className={mergeClasses(classes.tool, controls.icon)}
                icon={<ChevronDown16Regular />}
                iconPosition="after"
                data-batch-fields
              >
                {t('albumBatch.fields')}
              </Button>
            </MenuTrigger>
            <MenuSurface>
              <MenuList>
                {BATCH_FIELDS.map((field) => (
                  <MenuItemCheckbox
                    key={field}
                    name="fields"
                    value={field}
                    disabled={job !== null || (fields.length === 1 && fields[0] === field)}
                  >
                    {t(FIELD_LABELS[field])}
                  </MenuItemCheckbox>
                ))}
              </MenuList>
            </MenuSurface>
          </Menu>
        </div>
      </header>
      {phase === 'failed' && (
        <PageNotice
          intent="error"
          className={styles.notice}
          action={{ label: t('album.retry'), run: service.reload }}
        >
          {t('albumBatch.readFailed')}
        </PageNotice>
      )}
      {lacksModule && (
        <PageNotice
          intent="info"
          className={styles.notice}
          action={{
            label: t('online.download'),
            run: () => void components.install(MODULES.wy),
          }}
          onDismiss={() => setHidden(true)}
        >
          {t('albumBatch.notInstalled', { source: originName(t, 'wy') })}
        </PageNotice>
      )}
      {[...stopped].map(([id, reason]) => (
        <PageNotice
          key={id}
          intent="warning"
          className={styles.notice}
          action={
            reason === 'sign-in'
              ? { label: t('online.signIn'), run: single.openAccounts }
              : { label: t('album.retry'), run: () => service.resume(id) }
          }
        >
          {t(reason === 'sign-in' ? 'albumBatch.signIn' : 'albumBatch.offline', {
            source: originName(t, id),
          })}
        </PageNotice>
      ))}
      {failures && result && (
        <FilesNotice
          className={styles.notice}
          text={count(
            failures.count,
            ...failureText({ kind: result.kind, reason: failures.reason }),
          )}
          paths={failures.paths}
        />
      )}
      {result && result.albums > 0 && (
        <PageNotice
          intent="info"
          className={styles.notice}
          data-batch-result
          {...(result.kind === 'write'
            ? { action: { label: t('album.undo'), run: () => void service.undo() } }
            : {})}
          onDismiss={service.dismissResult}
        >
          {t(plural(result.albums, ...RESULT_TEXT[result.kind]), {
            albums: result.albums,
            files: result.files,
          })}
        </PageNotice>
      )}
      {run === 'idle' && !job && lists.confirm[0] && (
        <PageNotice
          intent="info"
          className={styles.notice}
          action={{
            label: t('albumBatch.reviewAll'),
            run: () => lists.confirm[0] && open(lists.confirm[0]),
          }}
        >
          {count(lists.confirm.length, 'albumBatch.toReviewOne', 'albumBatch.toReview')}
        </PageNotice>
      )}
      <div ref={setScroller} className={styles.list}>
        {phase === 'loading' ? (
          <Spinner className={styles.waiting} aria-label={t('albumInfo.title')} />
        ) : rows.length ? (
          <SearchResultList
            key={filter}
            items={rows}
            keyOf={keyOf}
            cell={CELL}
            playsOnEnter={opensOnEnter}
            renderItem={(item, props) => (
              <BatchRow
                {...props}
                item={item}
                fields={fields}
                looking={looking.has(item.key)}
                tickable={tickable}
                onToggle={onToggle}
              />
            )}
            scroller={scroller}
            label={t('albumInfo.title')}
            view="album-batch"
            active={focused}
            onActive={setFocused}
            onActivate={open}
            onMenu={(_, at, selection) => setMenu({ at, items: selection })}
            onAll={() => Promise.resolve(rows)}
            header={
              <BatchHeader
                items={rows}
                fields={fields}
                tickable={tickable}
                onToggle={(on) => service.toggle(keysOf(rows), on)}
              />
            }
          />
        ) : (
          phase === 'ready' && (
            <EmptyState
              icon={<Tag48Regular />}
              title={t(items.length ? 'albumBatch.noMatches' : 'albumBatch.complete')}
            />
          )
        )}
      </div>
      <ContextMenu
        at={menu?.at ?? null}
        targetKey={JSON.stringify(target.map(keyOf))}
        title={
          target.length === 1 && only
            ? only.album.name
            : t('album.menuAlbums', { count: target.length })
        }
        {...(target.length === 1 && only ? { subtitle: albumArtistOf(only.album) } : {})}
        items={entries}
        backLabel={t('context.back')}
        modal
        onClose={() => setMenu(null)}
      />
      <Dialog
        open={confirming}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open) setConfirming(false);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {count(asked.albums, 'albumBatch.confirmTitleOne', 'albumBatch.confirmTitle')}
            </DialogTitle>
            <DialogContent>
              {count(asked.tracks, 'albumBatch.confirmTracksOne', 'albumBatch.confirmTracks')}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                onClick={() => {
                  setConfirming(false);
                  void service.write();
                }}
              >
                {t('albumBatch.confirmWrite')}
              </Button>
              <Button
                className={controls.field}
                data-dialog-focus
                onClick={() => setConfirming(false)}
              >
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </section>
  );
}
