import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowSync16Regular, Copy16Regular, Edit16Regular } from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type ReactElement } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import type { Translate } from '../../i18n/translate.ts';
import { FindBox } from '../../kit/FindBox.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { InfoCopy } from '../../track/info/InfoCopy.tsx';
import { InfoAction, InfoFold } from '../../track/info/InfoParts.tsx';
import type { TrackInfoService } from '../../track/info/trackInfo.ts';
import {
  filterInfoTags,
  type InfoTag,
  type TrackInfoState,
} from '../../track/info/trackInfoModel.ts';
import { infoSectionNotice } from '../../track/info/trackInfoRows.ts';
import { tagEditsKey, type TagEdit, type TagEditOutcome } from '../../track/tagEdits.ts';
import { SongTagForm } from './SongTagForm.tsx';
import styles from './SongTags.module.css';
import { FACT_GAP } from '../../kit/factGap.ts';

const useStyles = makeStyles({
  icon: { minWidth: '28px', width: '28px', height: '28px' },
  search: { flex: '1 1 0', minWidth: '0', maxWidth: '360px' },
  result: { marginBottom: tokens.spacingVerticalM },
});

interface TagProps {
  readonly state: TrackInfoState;
  readonly service: Pick<TrackInfoService, 'copyTags' | 'refresh'>;
  readonly t: Translate;
  readonly tags: readonly InfoTag[];
  readonly track: LibraryTrack;
}

/** 「全部标签」：默认收起，标题后写字段数与标签从哪里读来 */
export function SongTags(props: TagProps) {
  const { state, t, tags, track } = props;
  const edits = useAtomValueRawSync(useService(tagEditsKey).edits);
  const edit = edits.get(track.handle);
  const editing = edit?.phase === 'editing' || (edit?.phase === 'saving' && edit.draft.length > 0);
  const notice = infoSectionNotice(state, 'tags');
  const count = t('trackInfo.tagCount', { count: tags.length });
  const source = t(state.tagSource === 'file' ? 'trackInfo.fileTags' : 'trackInfo.hostTags');
  return (
    <InfoFold
      title={t('trackInfo.tags')}
      name="tags"
      note={notice ? count : `${count}${FACT_GAP}${source}`}
      // 上次离开时还在编辑，或有还没看到的结果
      startOpen={edit !== undefined}
    >
      {edit && editing ? (
        <SongTagForm track={track} edit={edit} t={t} />
      ) : notice ? (
        <p className={styles.notice} role="status">
          {t(notice)}
        </p>
      ) : (
        <TagList {...props} edit={edit} />
      )}
    </InfoFold>
  );
}

/** 字数或行数超过它的值默认收起，并独占一行 */
const LONG_TEXT = 160;
const LONG_LINES = 4;

/** 一个字段的值。多个值各成一枚胶囊，与含分隔符的单个值区分；长文字默认只显示前几行 */
function TagValue({ values, t }: { readonly values: readonly string[]; readonly t: Translate }) {
  const [open, setOpen] = useState(false);
  if (values.length > 1)
    return (
      <dd className={styles.many}>
        {values.map((value, index) => (
          <span key={index} className={styles.one} data-tip={value}>
            <InfoCopy text={value} pill>
              {value || t('trackInfo.emptyValue')}
            </InfoCopy>
          </span>
        ))}
      </dd>
    );
  const [value = ''] = values;
  return (
    <dd className={styles.value}>
      <InfoCopy text={value}>
        <span className={styles.text} data-clamped={(isLong(values) && !open) || undefined}>
          {value || t('trackInfo.emptyValue')}
        </span>
      </InfoCopy>
      {isLong(values) && (
        <InfoAction expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? 'trackInfo.showLess' : 'song.moreValue')}
        </InfoAction>
      )}
    </dd>
  );
}

const isLong = (values: readonly string[]) =>
  values.some((value) => value.length > LONG_TEXT || value.split('\n').length > LONG_LINES);

/** 上一次写入或撤销的结果 */
const RESULTS: Readonly<Partial<Record<TagEditOutcome, MessageKey>>> = {
  saved: 'tagEdit.saved',
  undone: 'tagEdit.undone',
  unread: 'tagEdit.unread',
  undoChanged: 'tagEdit.undoChanged',
  undoFailed: 'tagEdit.undoFailed',
};

function TagList({
  service,
  t,
  tags,
  track,
  edit,
}: TagProps & { readonly edit: TagEdit | undefined }) {
  const edits = useService(tagEditsKey);
  const result = edit?.outcome && RESULTS[edit.outcome];
  const busy = edit !== undefined && edit.phase !== 'idle';
  const controls = useViewControlStyles();
  const classes = useStyles();
  const [search, setSearch] = useState('');
  const filtered = filterInfoTags(tags, search);
  const key = (label: string, icon: ReactElement, run: () => void, disabled = false) => (
    <Tooltip content={label} relationship="label">
      <Button
        className={mergeClasses(classes.icon, controls.icon)}
        appearance="subtle"
        icon={icon}
        disabled={disabled}
        onClick={run}
      />
    </Tooltip>
  );
  return (
    <>
      <div className={styles.tools}>
        <FindBox
          className={classes.search}
          size="small"
          label={t('trackInfo.search')}
          value={search}
          onText={setSearch}
        />
        {key(t('tagEdit.edit'), <Edit16Regular />, () => void edits.begin(track), busy)}
        {key(t('trackInfo.copyTags'), <Copy16Regular />, () => void service.copyTags())}
        {key(t('trackInfo.refresh'), <ArrowSync16Regular />, () => service.refresh())}
      </div>
      {edit && result && (
        <PageNotice
          className={classes.result}
          intent={edit.outcome === 'saved' || edit.outcome === 'undone' ? 'info' : 'warning'}
          data-tag-notice={edit.outcome}
          {...(edit.undo.length
            ? { action: { label: t('tagEdit.undo'), run: () => void edits.undo(track) } }
            : {})}
          onDismiss={() => edits.clear(track)}
        >
          {t(result)}
        </PageNotice>
      )}
      {tags.length === 0 || filtered.length === 0 ? (
        <p className={styles.notice}>
          {t(tags.length === 0 ? 'trackInfo.noTags' : 'trackInfo.noResults')}
        </p>
      ) : (
        <dl className={styles.rows}>
          {filtered.map((tag) => (
            <div className={styles.tag} key={tag.name} data-wide={isLong(tag.values) || undefined}>
              <dt data-tip={tag.name}>{tag.name}</dt>
              <TagValue values={tag.values} t={t} />
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
