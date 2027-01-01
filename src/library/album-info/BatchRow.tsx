import { Button, Checkbox, Spinner } from '@fluentui/react-components';
import { Checkmark16Regular, MoreHorizontal16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, type SyntheticEvent } from 'react';
import { albumArtistOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import type { Translate } from '../../i18n/translate.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useChangeFade } from '../../motion/useChangeFade.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { SearchListItemProps } from '../search/SearchResultList.tsx';
import { SongArt } from '../SongArt.tsx';
import { FIELD_LABELS } from './albumFields.ts';
import { BATCH_FIELDS, type BatchField } from './albumGaps.ts';
import type { BatchItem } from './batchItems.ts';
import styles from './BatchRow.module.css';
import { FACT_GAP } from '../../kit/factGap.ts';

const COVER = 40;
const stop = (event: SyntheticEvent) => event.stopPropagation();

/** 行尾写的状态。可以直接写入的不写，内容已填在行里 */
function statusOf({ outcome, group }: BatchItem, t: Translate): string {
  if (outcome) return t(`albumBatch.${outcome}`);
  return group === 'none' ? t('albumInfo.notFound') : '';
}

interface BatchRowProps extends SearchListItemProps<BatchItem> {
  readonly item: BatchItem;
  readonly fields: readonly BatchField[];
  readonly looking: boolean;
  /** 写入期间为假 */
  readonly tickable: boolean;
  onToggle(item: BatchItem, on: boolean): void;
}

/** 一个字段的内容，查到时原位淡入 */
function Cell({
  field,
  value,
  fill,
  off,
}: {
  readonly field: BatchField;
  readonly value: string;
  /** 将要填入的内容 */
  readonly fill: boolean;
  /** 没有选进「补全内容」 */
  readonly off: boolean;
}) {
  const cell = useRef<HTMLSpanElement>(null);
  useChangeFade(cell, value);
  return (
    <span
      ref={cell}
      className={styles.cell}
      data-field={field}
      data-fill={fill || undefined}
      data-off={off || undefined}
      data-tip={value || undefined}
    >
      {value}
    </span>
  );
}

/** 批量补全里的一张专辑：各字段一列，将要填入的内容用强调色 */
export function BatchRow({ item, fields, looking, tickable, onToggle, ...row }: BatchRowProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const controls = useViewControlStyles();
  const { album, gaps, proposals } = item;
  const ready = item.group === 'ready';
  const next = ready ? proposals.filter(({ on }) => on) : [];
  const existing: Readonly<Record<BatchField, string>> = {
    date: album.year,
    genre: album.genre,
    label: album.label,
    catalog: '',
  };
  const artist = albumArtistOf(album);
  const tracks = t(plural(album.trackCount, 'album.menuTracksOne', 'album.menuTracks'), {
    count: album.trackCount,
  });
  const status = statusOf(item, t);
  const text = looking ? t('albumBatch.looking') : status;
  const tick = useRef<HTMLSpanElement>(null);
  useChangeFade(tick, item.group === 'ready' ? 'ready' : null);
  const state = useRef<HTMLSpanElement>(null);
  useChangeFade(state, looking ? 'looking' : (item.outcome ?? item.group));
  return (
    <div
      id={row.id}
      role="option"
      aria-selected={row.selected}
      aria-posinset={row.position}
      aria-setsize={row.total}
      aria-label={`${album.name}, ${artist}`}
      className={styles.row}
      data-press-menu
      data-batch-album={album.name}
      data-selected={row.selected || undefined}
      data-focused={row.focused || undefined}
      onClick={(event) => {
        if (event.detail < 2)
          row.onSelect(item, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey });
      }}
      onDoubleClick={(event) => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) row.onActivate(item, false);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        row.onMenu(item, { x: event.clientX, y: event.clientY });
      }}
    >
      <span ref={tick} className={styles.tick} onClick={stop} onDoubleClick={stop}>
        {ready && (
          <Checkbox
            checked={item.on}
            disabled={!tickable}
            tabIndex={-1}
            aria-label={t('albumBatch.select', { album: album.name })}
            onChange={() => onToggle(item, !item.on)}
          />
        )}
      </span>
      <SongArt album={album} size={COVER} />
      <div className={styles.names}>
        <span className={styles.title} data-tip={album.name}>
          {album.name}
        </span>
        <span className={styles.artist}>{[artist, tracks].filter(Boolean).join(FACT_GAP)}</span>
      </div>
      {BATCH_FIELDS.map((field) => {
        const fill = next.find((proposal) => proposal.field === field)?.text;
        return (
          <Cell
            key={field}
            field={field}
            value={
              item.written.get(field) ?? fill ?? (gaps[field] === 'all' ? '—' : existing[field])
            }
            fill={fill !== undefined && item.on}
            off={!fields.includes(field)}
          />
        );
      })}
      <span className={styles.summary}>
        {next.map(({ field }) => t(FIELD_LABELS[field])).join(t('songs.quoteSeparator'))}
      </span>
      <span
        ref={state}
        className={styles.status}
        data-tip={(item.outcome === 'wav' ? t('albumBatch.wavReason') : text) || undefined}
      >
        {looking ? (
          <Spinner size="extra-tiny" aria-hidden />
        ) : (
          item.outcome === 'written' && <Checkmark16Regular className={styles.mark} aria-hidden />
        )}
        {item.group === 'confirm' && !looking ? (
          <Button
            size="small"
            className={controls.field}
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              row.onActivate(item, false);
            }}
          >
            {t('albumBatch.review')}
          </Button>
        ) : (
          <span>{text}</span>
        )}
      </span>
      <span className={styles.keys} onClick={stop} onDoubleClick={stop}>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            size="small"
            tabIndex={-1}
            className={controls.icon}
            icon={<MoreHorizontal16Regular />}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              row.onMenu(item, { x: box.left, y: box.bottom });
            }}
          />
        </Tooltip>
      </span>
    </div>
  );
}

export function BatchHeader({
  items,
  fields,
  tickable,
  onToggle,
}: {
  readonly items: readonly BatchItem[];
  readonly fields: readonly BatchField[];
  readonly tickable: boolean;
  onToggle(on: boolean): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const ready = items.filter(({ group }) => group === 'ready');
  const some = ready.some(({ on }) => on);
  return (
    <div className={styles.header}>
      <span className={styles.tick}>
        {ready.length > 0 && (
          <Checkbox
            checked={!some ? false : ready.every(({ on }) => on) ? true : 'mixed'}
            disabled={!tickable}
            aria-label={t('albumBatch.selectAll')}
            onChange={() => onToggle(!some)}
          />
        )}
      </span>
      <span className={styles.coverSpace} aria-hidden />
      <span className={styles.names}>{t('albumBatch.albums')}</span>
      {BATCH_FIELDS.map((field) => (
        <span key={field} className={styles.cell} data-off={!fields.includes(field) || undefined}>
          {t(FIELD_LABELS[field])}
        </span>
      ))}
      <span className={styles.status}>{t('albumBatch.end')}</span>
      <span className={styles.keys} aria-hidden />
    </div>
  );
}
