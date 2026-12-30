import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Input,
  makeStyles,
  mergeClasses,
  Spinner,
  Textarea,
  tokens,
} from '@fluentui/react-components';
import { Add16Regular, Delete16Regular } from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useLayoutEffect, useRef, useState, type ReactElement, type SyntheticEvent } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import type { Translate } from '../../i18n/translate.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { Dialog, useDialogExit } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import { FieldAdder } from '../../track/FieldAdder.tsx';
import type { InfoTag } from '../../track/info/trackInfoModel.ts';
import {
  tagChanges,
  tagEditsKey,
  type TagChange,
  type TagEdit,
  type TagEditOutcome,
} from '../../track/tagEdits.ts';
import styles from './SongTagForm.module.css';

/** 常有多行内容的字段 */
const MULTILINE = new Set(['COMMENT', 'DESCRIPTION', 'LYRICS', 'UNSYNCEDLYRICS']);
/** 单个值超过这么多字时用多行框 */
const LONG_VALUE = 80;

const NOTICES: Readonly<Partial<Record<TagEditOutcome, MessageKey>>> = {
  unread: 'tagEdit.unread',
  changed: 'tagEdit.changed',
  ascii: 'tagEdit.ascii',
  failed: 'tagEdit.failed',
};

const useStyles = makeStyles({
  icon: { minWidth: '24px', width: '24px', height: '24px' },
  box: { width: '100%', minWidth: '0' },
  review: { maxWidth: '720px' },
  notice: { marginTop: tokens.spacingVerticalM },
});

const keyOf = (name: string) => name.toUpperCase();

/** 编辑中的全部标签：每个字段一格，清空就是删除。提交后先列出改动，确认了才写入文件 */
export function SongTagForm({
  track,
  edit,
  t,
}: {
  readonly track: LibraryTrack;
  readonly edit: TagEdit;
  readonly t: Translate;
}) {
  const edits = useService(tagEditsKey);
  const controls = useViewControlStyles();
  const classes = useStyles();
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef<{ readonly name: string; readonly index: number } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const { base, draft, outcome } = edit;
  const changes = tagChanges(base, draft);
  const changed = new Set(changes.map(({ name }) => keyOf(name)));
  const saving = edit.phase === 'saving';
  const notice = outcome && NOTICES[outcome];

  // 新加的框出现后把焦点放进去
  useLayoutEffect(() => {
    const target = pending.current;
    if (!target) return;
    pending.current = null;
    const boxes = form.current?.querySelectorAll<HTMLElement>('[data-tag-value]') ?? [];
    [...boxes].filter((box) => box.dataset.tagValue === keyOf(target.name))[target.index]?.focus();
  });

  const replace = (name: string, values: readonly string[] | null) =>
    edits.change(
      track,
      draft.flatMap((tag) => (tag.name !== name ? [tag] : values ? [{ name, values }] : [])),
    );
  const addField = (name: string) => {
    const existing = draft.find((tag) => keyOf(tag.name) === keyOf(name));
    pending.current = { name, index: 0 };
    edits.change(track, existing ? draft : [...draft, { name: keyOf(name), values: [''] }]);
  };
  const review = (event: SyntheticEvent) => {
    event.preventDefault();
    if (changes.length && !saving) setReviewing(true);
  };
  const key = (label: string, icon: ReactElement, run: () => void) => (
    <Tooltip content={label} relationship="label">
      <Button
        className={mergeClasses(classes.icon, controls.icon)}
        appearance="subtle"
        icon={icon}
        disabled={saving}
        onClick={run}
      />
    </Tooltip>
  );

  return (
    <form
      ref={form}
      className={styles.form}
      data-tag-form
      onSubmit={review}
      onKeyDown={(event) => {
        if (event.key.toLowerCase() === 's' && event.ctrlKey && !event.altKey) review(event);
      }}
    >
      <div className={styles.fields}>
        {draft.map((tag) => {
          const { name } = tag;
          const values = tag.values.length ? tag.values : [''];
          const multiline = isMultiline(name, base);
          return (
            <div
              key={name}
              className={styles.field}
              data-wide={multiline || undefined}
              data-changed={changed.has(keyOf(name)) || undefined}
            >
              <div className={styles.head}>
                <span className={styles.name} data-tip={name}>
                  {name}
                </span>
                <span className={styles.keys}>
                  {key(t('tagEdit.addValue', { name }), <Add16Regular />, () => {
                    pending.current = { name, index: values.length };
                    replace(name, [...values, '']);
                  })}
                  {key(t('tagEdit.removeField', { name }), <Delete16Regular />, () =>
                    replace(name, null),
                  )}
                </span>
              </div>
              {values.map((value, index) => {
                const shared = {
                  className: mergeClasses(classes.box, controls.field),
                  value,
                  disabled: saving,
                  'aria-label': values.length > 1 ? `${name} ${index + 1}` : name,
                  'data-tag-value': keyOf(name),
                  onChange: (_: unknown, data: { readonly value: string }) =>
                    replace(
                      name,
                      values.map((old, at) => (at === index ? data.value : old)),
                    ),
                };
                return multiline ? (
                  <Textarea key={index} {...shared} resize="vertical" rows={4} />
                ) : (
                  <Input key={index} {...shared} />
                );
              })}
            </div>
          );
        })}
      </div>
      {notice && (
        <PageNotice className={classes.notice} intent="warning" data-tag-notice={outcome}>
          {t(notice)}
        </PageNotice>
      )}
      <div className={styles.actions}>
        <FieldAdder
          names={draft.map(({ name }) => name)}
          disabled={saving}
          t={t}
          onAdd={addField}
        />
        <span className={styles.buttons}>
          {saving && <Spinner size="tiny" label={t('tagEdit.saving')} />}
          <Button className={controls.field} disabled={saving} onClick={() => edits.clear(track)}>
            {t(changes.length ? 'tagEdit.discard' : 'tagEdit.cancel')}
          </Button>
          <Button appearance="primary" type="submit" disabled={saving || !changes.length}>
            {changes.length ? t('tagEdit.review', { count: changes.length }) : t('tagEdit.save')}
          </Button>
        </span>
      </div>
      {reviewing && (
        <TagReview
          changes={changes}
          t={t}
          onClose={() => setReviewing(false)}
          onSave={() => void edits.save(track)}
        />
      )}
    </form>
  );
}

/** 按文件里的值定，不看草稿：输入途中换框会丢焦点 */
function isMultiline(name: string, base: readonly InfoTag[]): boolean {
  const values = base.find((tag) => keyOf(tag.name) === keyOf(name))?.values ?? [];
  return (
    MULTILINE.has(keyOf(name)) ||
    values.some((value) => value.length > LONG_VALUE || value.includes('\n'))
  );
}

/** 写入文件之前列出每个字段改前改后的值 */
function TagReview({
  changes,
  t,
  onClose,
  onSave,
}: {
  readonly changes: readonly TagChange[];
  readonly t: Translate;
  readonly onClose: () => void;
  readonly onSave: () => void;
}) {
  const controls = useViewControlStyles();
  const classes = useStyles();
  const exit = useDialogExit(onClose);
  const cell = (values: readonly string[], none: string) =>
    values.length ? (
      values.map((value, index) => (
        <span key={index} className={styles.value}>
          {value}
        </span>
      ))
    ) : (
      <span className={styles.none}>{none}</span>
    );
  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, data) => {
        if (!data.open) exit.close();
      }}
    >
      <DialogSurface className={classes.review} data-tag-review>
        <DialogBody>
          <DialogTitle>{t('tagEdit.reviewTitle')}</DialogTitle>
          <DialogContent>
            <table className={styles.review}>
              <thead>
                <tr>
                  <th scope="col">{t('tagEdit.field')}</th>
                  <th scope="col">{t('tagEdit.before')}</th>
                  <th scope="col">{t('tagEdit.after')}</th>
                </tr>
              </thead>
              <tbody>
                {changes.map(({ name, before, after }) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>{cell(before, t('tagEdit.none'))}</td>
                    <td>{cell(after, t('tagEdit.removed'))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DialogContent>
          <DialogActions>
            <Button className={controls.field} onClick={exit.close}>
              {t('tagEdit.back')}
            </Button>
            <Button
              appearance="primary"
              onClick={() => {
                exit.close();
                onSave();
              }}
            >
              {t('tagEdit.write')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
