import {
  Button,
  Checkbox,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Input,
  makeStyles,
  mergeClasses,
  Spinner,
  tokens,
} from '@fluentui/react-components';
import {
  CheckmarkCircle20Regular,
  ChevronDown16Regular,
  ChevronLeft20Regular,
  ChevronRight20Regular,
  ChevronUp16Regular,
  Warning20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { albumArtistOf, type Album } from '../../host/libraryContract.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import type { StepDirection } from '../../motion/stepTransition.ts';
import { Dialog } from '../../motion/Surfaces.tsx';
import { DURATION_MS } from '../../motion/timing.ts';
import { useChangeFade } from '../../motion/useChangeFade.ts';
import { useRowMotion } from '../../motion/useRowMotion.ts';
import { useStepMotion } from '../../motion/useStepMotion.ts';
import { musicComponentsKey } from '../../playback/musicComponents.ts';
import { durationText } from '../../table/cellText.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import { InfoBars } from '../../track/info/InfoParts.tsx';
import { AlbumColorTheme } from '../AlbumColorTheme.tsx';
import { Cover } from '../search/online/OnlineItems.tsx';
import { SongArt } from '../SongArt.tsx';
import { albumBatchKey } from './albumBatch.ts';
import { FIELD_LABELS, type FieldEdit, type FieldProposal } from './albumFields.ts';
import {
  albumInfoKey,
  matchOf,
  proposalsOf,
  writePlan,
  type AlbumInfo,
  type AlbumReview,
} from './albumInfo.ts';
import styles from './AlbumInfoDialog.module.css';
import { AlbumPicker } from './AlbumPicker.tsx';
import { ALBUM_SOURCES, type FoundAlbum } from './albumSources.ts';
import { failureText } from './failureText.ts';
import { FilesNotice } from './FilesNotice.tsx';
import { MODULES, originName } from './originName.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

/** 顶边：按常见的内容高度居中 */
const SURFACE_TOP = `max(${tokens.spacingVerticalXXXL}, calc((100dvh - 540px) / 2))`;

const useStyles = makeStyles({
  // 高度变化时顶边不动，只有底边伸缩；内容多时在框里滚，上下都露出后面的页面
  surface: {
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    width: 'min(760px, calc(100vw - 32px))',
    maxWidth: 'none',
    maxHeight: `calc(100dvh - ${SURFACE_TOP} - ${tokens.spacingVerticalXXL})`,
    marginTop: SURFACE_TOP,
    marginBottom: 'auto',
  },
  body: { flex: '1 1 auto', minHeight: 0, maxHeight: 'none' },
  actions: { gridColumnStart: 1, justifySelf: 'stretch', justifyContent: 'flex-end' },
  // 文字与标题左缘对齐
  ignore: { marginRight: 'auto', marginLeft: `calc(${tokens.spacingHorizontalM} * -1)` },
  input: { width: '100%' },
});

const COVER = 72;
/** 查找期间各行占位的宽度，百分比 */
const WAITING = [46, 62, 38, 54];
/** 曲目多于这么多首时只列没有对应的 */
const LISTED = 200;
/** 收起曲目时，底边 167 ms 收上去并盖住各行。早两帧卸掉：底边到位后它们还在，正文会闪出滚动条 */
const CLOSING_MS = DURATION_MS.fast - 34;

/** 「补全专辑信息」的对话框，整页一份 */
export function AlbumInfoDialogHost() {
  const service = useService(albumInfoKey);
  const review = useAtomValueRawSync(service.review);
  // 关闭后保留，退场时内容不变。重新打开时换一份对话框，不接着上一次的位置播换张
  const [last, setLast] = useState({ review, session: 0, direction: 'forward' as StepDirection });
  if (review && review !== last.review)
    setLast({
      review,
      session: last.session + (review.keys === last.review?.keys ? 0 : 1),
      direction: review.at < (last.review?.at ?? 0) ? 'back' : 'forward',
    });
  const shown = last.review;
  const key = review?.keys[review.at];
  const next = review?.keys[review.at + 1];
  const infos = useAtomValueRawSync(service.infos);
  useEffect(() => (key === undefined ? undefined : service.want(key)), [service, key]);
  // 下一张先查着，转过去时不用等
  useEffect(() => (next === undefined ? undefined : service.want(next)), [service, next]);
  const shownKey = shown?.keys[shown.at] ?? '';
  const info = infos.get(shownKey);
  if (!shown) return null;
  const dialog = (
    <ReviewDialog
      key={last.session}
      open={review !== null}
      review={shown}
      direction={last.direction}
      infoKey={shownKey}
      info={info}
    />
  );
  return shown.batch ? (
    dialog
  ) : (
    <AlbumColorTheme album={info?.album ?? null}>{dialog}</AlbumColorTheme>
  );
}

function ReviewDialog({
  open,
  review,
  direction,
  infoKey,
  info,
}: {
  readonly open: boolean;
  readonly review: AlbumReview;
  readonly direction: StepDirection;
  readonly infoKey: string;
  readonly info: AlbumInfo | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const service = useService(albumInfoKey);
  const batch = useService(albumBatchKey);
  const genres = useAtomValueRawSync(service.genres);
  const proposals = useMemo(() => (info ? proposalsOf(info, genres) : []), [info, genres]);
  const { chosen, writable, wavs } = useMemo(() => {
    const fields = proposals.filter(({ on }) => on);
    const { plan, wavs: skipped } = writePlan(info ?? { tracks: [], tags: [] }, fields);
    return { chosen: fields.length, writable: plan.length > 0, wavs: skipped };
  }, [info, proposals]);
  const total = review.keys.length;
  const job = info?.job ?? null;
  const surface = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLSpanElement>(null);
  useStepMotion({ surface, page, footer, content }, String(review.at), direction, open);
  useChangeFade(counter, String(review.at));
  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => {
        if (!data.open) service.close();
      }}
    >
      <DialogSurface
        ref={surface}
        className={classes.surface}
        data-album-info={info?.album?.name ?? ''}
      >
        <DialogBody className={classes.body}>
          <DialogTitle
            action={
              total > 1 ? (
                <span className={styles.step}>
                  <span ref={counter}>
                    {t('albumInfo.position', { index: review.at + 1, count: total })}
                  </span>
                  <Tooltip content={t('albumInfo.previous')} relationship="label">
                    <Button
                      appearance="subtle"
                      className={controls.icon}
                      icon={<ChevronLeft20Regular />}
                      disabledFocusable={review.at === 0}
                      onClick={() => service.step(-1)}
                    />
                  </Tooltip>
                  <Tooltip content={t('albumInfo.next')} relationship="label">
                    <Button
                      appearance="subtle"
                      className={controls.icon}
                      icon={<ChevronRight20Regular />}
                      disabledFocusable={review.at === total - 1}
                      onClick={() => service.step(1)}
                    />
                  </Tooltip>
                </span>
              ) : null
            }
          >
            {t('albumInfo.title')}
          </DialogTitle>
          <DialogContent ref={page}>
            <div ref={content}>
              {info && <Notices infoKey={infoKey} info={info} wavs={wavs} />}
              {info?.album && (info.phase === 'ready' || info.phase === 'loading') ? (
                <Comparison
                  key={infoKey}
                  infoKey={infoKey}
                  info={info}
                  album={info.album}
                  proposals={info.phase === 'ready' ? proposals : []}
                />
              ) : (
                (!info || info.phase === 'loading') && (
                  <Spinner className={styles.loading} label={t('albumDetail.opening')} />
                )
              )}
            </div>
          </DialogContent>
          <DialogActions ref={footer} className={classes.actions}>
            {review.batch && (
              <Button
                appearance="subtle"
                className={mergeClasses(classes.ignore, controls.icon)}
                disabled={job !== null}
                onClick={() => {
                  batch.ignore([infoKey], true);
                  service.step(1);
                }}
              >
                {t('albumInfo.ignore')}
              </Button>
            )}
            <Button
              appearance="primary"
              disabledFocusable={!writable || job !== null}
              data-info-write
              onClick={() => void service.write(infoKey)}
            >
              {job
                ? t('albumInfo.writing', { done: job.done + 1, total: job.total })
                : chosen
                  ? t(plural(chosen, 'albumInfo.writeOne', 'albumInfo.write'), { count: chosen })
                  : t('albumInfo.writeNone')}
            </Button>
            <Button className={controls.field} onClick={service.close}>
              {t(total > 1 ? 'common.dismiss' : 'common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** 读写的问题与查不了的来源。模块没有安装只在没有认出专辑时提 */
function Notices({
  infoKey,
  info,
  wavs,
}: {
  readonly infoKey: string;
  readonly info: AlbumInfo;
  /** 不会写入的 WAV 文件 */
  readonly wavs: readonly string[];
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const service = useService(albumInfoKey);
  const components = useService(musicComponentsKey);
  const count = (value: number, one: MessageKey, other: MessageKey) =>
    t(plural(value, one, other), { count: value });
  const { failures, written } = info;
  const ready = info.phase === 'ready';
  const searching = ALBUM_SOURCES.some((id) => info.sources[id].phase === 'searching');
  return (
    <div className={styles.notices}>
      {info.phase === 'missing' && (
        <PageNotice intent="warning">{t('albumDetail.missing')}</PageNotice>
      )}
      {info.phase === 'failed' && (
        <PageNotice
          intent="error"
          action={{ label: t('album.retry'), run: () => service.reload(infoKey) }}
        >
          {t('albumInfo.readFailed')}
        </PageNotice>
      )}
      {failures && (
        <FilesNotice
          text={count(failures.count, ...failureText(failures))}
          paths={failures.paths}
        />
      )}
      {ready && wavs.length > 0 && (
        <FilesNotice text={count(wavs.length, 'albumInfo.wavOne', 'albumInfo.wav')} paths={wavs} />
      )}
      {ready && info.unread > 0 && (
        <PageNotice intent="warning">
          {count(info.unread, 'albumInfo.unreadOne', 'albumInfo.unread')}
        </PageNotice>
      )}
      {written && !info.job && (
        <PageNotice
          intent="info"
          action={{ label: t('album.undo'), run: () => void service.undo(infoKey) }}
        >
          {count(written.files, 'albumInfo.writtenOne', 'albumInfo.written')}
        </PageNotice>
      )}
      {ready &&
        ALBUM_SOURCES.map((id) => {
          const { phase } = info.sources[id];
          const source = originName(t, id);
          if (phase === 'sign-in')
            return (
              <PageNotice
                key={id}
                intent="warning"
                action={{ label: t('online.signIn'), run: service.openAccounts }}
              >
                {t('albumBatch.signIn', { source })}
              </PageNotice>
            );
          if (phase === 'failed')
            return (
              <PageNotice
                key={id}
                intent="warning"
                action={{ label: t('album.retry'), run: () => service.retry(infoKey, id) }}
              >
                {t('albumInfo.offline', { source })}
              </PageNotice>
            );
          return phase === 'not-installed' && id === 'wy' && !searching && !matchOf(info) ? (
            <PageNotice
              key={id}
              intent="info"
              action={{
                label: t('online.download'),
                run: () => void components.install(MODULES.wy),
              }}
            >
              {t('albumBatch.notInstalled', { source })}
            </PageNotice>
          ) : null;
        })}
    </div>
  );
}

/** 对照表：左列是媒体库里的，右列是匹配的专辑，专辑、各字段与曲目都按这两列对齐 */
function Comparison({
  infoKey,
  info,
  album,
  proposals,
}: {
  readonly infoKey: string;
  readonly info: AlbumInfo;
  readonly album: Album;
  readonly proposals: readonly FieldProposal[];
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const service = useService(albumInfoKey);
  const table = useRef<HTMLDivElement>(null);
  useRowMotion(table);
  const matchSide = useRef<HTMLDivElement>(null);
  const match = matchOf(info);
  useChangeFade(matchSide, match && `${match.id}\0${match.found.record.id}`);
  const reading = info.phase === 'loading';
  const searching = reading || ALBUM_SOURCES.some((id) => info.sources[id].phase === 'searching');
  const tracks = (count: number) =>
    t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count });
  const record = match?.found.record;
  const matched = ALBUM_SOURCES.flatMap((id) => {
    const source = info.sources[id];
    return source.phase === 'matched' ? [{ id, cover: source.found.record.cover }] : [];
  });
  return (
    <div ref={table} className={styles.compare}>
      <div className={styles.row}>
        <span />
        <span className={styles.head}>{t('albumInfo.library')}</span>
        <span className={styles.head}>
          {t('albumInfo.matched')}
          <AlbumPicker infoKey={infoKey} info={info} found={match !== null} disabled={reading} />
        </span>
      </div>
      <div className={styles.row}>
        <span />
        <div className={styles.side}>
          <SongArt album={album} size={COVER} />
          <div>
            <strong>{album.name}</strong>
            <span>{albumArtistOf(album)}</span>
            <small>{tracks(reading ? album.trackCount : info.tracks.length)}</small>
          </div>
        </div>
        <div ref={matchSide} className={styles.side} data-match={match?.id}>
          <Cover
            src={record?.cover ?? matched.find(({ cover }) => cover)?.cover ?? null}
            size={COVER}
          />
          {record ? (
            <div>
              <strong>{record.title}</strong>
              <span>{record.artist}</span>
              <small>
                {[
                  ...matched.map(({ id }) => originName(t, id)),
                  tracks(record.count ?? record.songs.length),
                ].join(FACT_GAP)}
              </small>
            </div>
          ) : searching ? (
            <Spinner size="tiny" label={t('albumInfo.searching')} />
          ) : (
            <span className={styles.none}>{t('albumInfo.notFound')}</span>
          )}
        </div>
      </div>
      <span className={styles.line} />
      {proposals.map((proposal) => (
        <FieldRow
          key={proposal.field}
          proposal={proposal}
          disabled={info.job !== null}
          onEdit={(edit) => service.edit(infoKey, proposal.field, edit)}
        />
      ))}
      {!proposals.length &&
        (searching ? (
          <InfoBars className={styles.waiting} widths={WAITING} />
        ) : (
          <p className={styles.wide}>{t('albumInfo.nothing')}</p>
        ))}
      {match && <span className={styles.line} />}
      {match && (
        <Tracks key={`${match.id}\0${match.found.record.id}`} info={info} found={match.found} />
      )}
    </div>
  );
}

/** 一个字段：左边是现有的值，右边是要写入的值，按一下可以改，改过的随即勾上 */
function FieldRow({
  proposal,
  disabled,
  onEdit,
}: {
  readonly proposal: FieldProposal;
  readonly disabled: boolean;
  onEdit(edit: FieldEdit): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const [editing, setEditing] = useState(false);
  const before = useRef<FieldEdit>({});
  const { field, text, now, on, origin, perTrack } = proposal;
  const name = t(FIELD_LABELS[field]);
  const shown = useRef<HTMLElement>(null);
  useChangeFade(shown, text);
  return (
    <div className={styles.row}>
      <span className={styles.label}>{name}</span>
      <span className={styles.now}>{now ?? '—'}</span>
      <span className={styles.next} data-off={!on || undefined}>
        <Checkbox
          checked={on}
          disabled={disabled || text.trim() === ''}
          aria-label={`${name} ${text}`}
          data-info-field={field}
          onChange={(_, { checked }) => onEdit({ on: checked === true })}
        />
        {editing ? (
          <Input
            className={mergeClasses(classes.input, controls.field)}
            size="small"
            autoFocus
            value={text}
            disabled={disabled}
            aria-label={name}
            onChange={(_, { value }) => onEdit({ text: value, on: true })}
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key !== 'Enter' && event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === 'Escape') onEdit(before.current);
              setEditing(false);
            }}
          />
        ) : perTrack ? (
          // 各首不同的值不能用一个框改
          <span ref={shown} className={styles.value}>
            {text}
          </span>
        ) : (
          <button
            ref={(button) => {
              shown.current = button;
            }}
            type="button"
            className={styles.value}
            disabled={disabled}
            aria-label={t('albumInfo.edit', { field: name })}
            onClick={() => {
              before.current = { text, on };
              setEditing(true);
            }}
          >
            {text}
          </button>
        )}
        {origin === 'folder' && <small>{originName(t, origin)}</small>}
      </span>
    </div>
  );
}

/** 曲目：有不匹配的时缺省展开。没有对应的一首在右列列出同一位置上没用到的那首 */
function Tracks({ info, found }: { readonly info: AlbumInfo; readonly found: FoundAlbum }) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const controls = useViewControlStyles();
  const { songs } = found.record;
  const missing = info.tracks.length - found.matched;
  const [open, setOpen] = useState(missing > 0);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(false), CLOSING_MS);
    return () => clearTimeout(timer);
  }, [closing]);
  const used = new Set(found.matches);
  const rows = info.tracks.flatMap((track, at) => {
    const index = found.matches[at] ?? null;
    if (info.tracks.length > LISTED && index !== null) return [];
    const other = songs[index ?? (used.has(at) ? -1 : at)];
    return [{ track, at, other, matched: index !== null }];
  });
  return (
    <div>
      <div className={styles.row}>
        <span className={styles.label}>{t('albumInfo.tracks')}</span>
        <span className={styles.fold}>
          {missing ? (
            <Warning20Regular className={styles.warn} />
          ) : (
            <CheckmarkCircle20Regular className={styles.ok} />
          )}
          {missing
            ? t(plural(missing, 'albumInfo.unmatchedOne', 'albumInfo.unmatched'), {
                count: missing,
              })
            : t('albumInfo.allMatched')}
          <Tooltip content={t('albumInfo.compareTracks')} relationship="label">
            <Button
              appearance="subtle"
              size="small"
              className={controls.icon}
              icon={open ? <ChevronUp16Regular /> : <ChevronDown16Regular />}
              aria-expanded={open}
              onClick={() => {
                setOpen(!open);
                setClosing(open);
              }}
            />
          </Tooltip>
        </span>
      </div>
      {(open || closing) && (
        <div className={styles.list} data-closing={closing || undefined} inert={closing}>
          {rows.slice(0, LISTED).map(({ track, at, other, matched }) => (
            <Fragment key={track.handle}>
              <span />
              <span className={styles.track} data-differs={!matched || undefined}>
                <span>{track.trackNumber || at + 1}</span>
                <span>{track.title}</span>
                <span>{durationText(track.duration)}</span>
              </span>
              <span className={styles.track} data-differs={!matched || undefined}>
                <span>{other?.number}</span>
                <span>{other?.title ?? '—'}</span>
                <span>{other?.durationMs ? durationText(other.durationMs / 1000) : ''}</span>
              </span>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
