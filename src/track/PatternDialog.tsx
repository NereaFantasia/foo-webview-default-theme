import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Label,
  makeStyles,
  mergeClasses,
  Spinner,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { BookInformation20Regular, ErrorCircle16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { Dialog, useDialogExit } from '../motion/Surfaces.tsx';
import styles from './PatternDialog.module.css';
import { QueryCopyButton, QueryEditor, type QueryEditorHandle } from './QueryEditor.tsx';
import { SyntaxReferenceColumn, SyntaxReferencePanel } from './syntax/SyntaxReference.tsx';
import type { ReferenceItem } from './syntax/syntaxReference.ts';
import type { PanelGroup } from './syntax/syntaxText.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';

/** 停止输入多久后重新求示例 */
const PREVIEW_DELAY_MS = 300;
/** 这里的串都只用 Title Formatting，参考栏只列字段与函数 */
const PATTERN_GROUPS: readonly PanelGroup[] = ['field', 'function'];

// 覆盖 Fluent 组件自身的尺寸：对话框表面的缺省最大宽度 600px，按钮的最小宽度与内边距
const useOverrideStyles = makeStyles({
  // 左栏的字符串框与示例占大头，参考栏定宽（样式表里的 `--reference-width`）
  surface: { width: 'min(880px, calc(100vw - 32px))', maxWidth: 'none' },
  action: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: `calc((100% - ${tokens.spacingHorizontalS}) / 2)`,
    minWidth: 0,
    paddingLeft: tokens.spacingHorizontalXS,
    paddingRight: tokens.spacingHorizontalXS,
  },
  actions: { justifySelf: 'stretch', justifyContent: 'flex-end' },
  // 宽窗常驻参考栏，窄窗收为按钮；合并 Fluent 按钮的 display 属性
  reference: { display: 'none', '@media (max-width: 760px)': { display: 'inline-flex' } },
});

/** 对话框里的一个字符串框；文字由调用方持有 */
export interface PatternField {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  /** 宿主无法编译这个串 */
  readonly invalid: boolean;
  readonly minRows: number;
  readonly maxRows: number;
  /** 标签行右端、复制键之前的件，如预设菜单 */
  readonly tools?: ReactNode;
  onChange(value: string): void;
}

/** 示例一行：左边对象的名字，右边串对它求出的值（空值已换成调用方要显示的字） */
export interface PatternSample {
  readonly key: string;
  readonly name: string;
  readonly value: string;
}

/** 示例此刻画什么：null 不画；loading 转圈；invalid、failed 各一行错误；数组是求出的各行 */
export type PatternPreviewView = null | 'loading' | 'invalid' | 'failed' | readonly PatternSample[];

/**
 * 示例的求值：`input` 停止变化一会儿后调 `run`，答复按输入认，输入换了之前的答复作废。`input` 为 null 时不求、答 null；
 * `epoch` 为 null 表示求值要的数据还没到，答 loading，到了（或换了一份）再求
 */
export function usePatternPreview<T>(
  input: string | null,
  epoch: number | null,
  run: (input: string) => Promise<T>,
): T | 'loading' | null {
  const [result, setResult] = useState<{
    readonly input: string;
    readonly epoch: number;
    readonly value: T;
  } | null>(null);
  useEffect(() => {
    if (input === null || epoch === null) return;
    let alive = true;
    const timer = setTimeout(() => {
      void run(input).then((value) => {
        if (alive) setResult({ input, epoch, value });
      });
    }, PREVIEW_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [input, epoch, run]);
  if (input === null) return null;
  return result?.input === input && result.epoch === epoch ? result.value : 'loading';
}

export interface PatternDialogProps {
  /** 对话框的种类，写在表面的 `data-pattern-dialog` 上 */
  readonly kind: string;
  readonly title: string;
  readonly fields: readonly PatternField[];
  readonly preview: PatternPreviewView;
  /** 字段与示例之间的件，如排序方向 */
  readonly extra?: ReactNode;
  /** foo_playcount 确认没装：补全与参考里依赖它的字段标签变警示色 */
  readonly playcountMissing: boolean;
  readonly save: {
    readonly label: string;
    readonly enabled: boolean;
    /** 没办成时按钮行左侧写的话；`run` 总答 true 的不用给 */
    readonly failure?: string;
    /** 办成答 true，对话框关掉；答 false 对话框留着、写出 `failure` */
    run(): Promise<boolean>;
  };
  /** 关掉的退场播完，调用方此时卸载 */
  onClosed(): void;
}

/**
 * 编辑 Title Formatting 串的对话框：左边是字符串框与示例，右边是语法参考栏，窄窗收成标签行里的按钮。
 * 打开时焦点在第一个字符串框里；`Ctrl+Enter` 等同主按钮
 */
export function PatternDialog(props: PatternDialogProps) {
  const controls = useViewControlStyles();
  const { fields, save } = props;
  const t = useAtomValueRawSync(translateAtom);
  const overrides = useOverrideStyles();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [referenceButton, setReferenceButton] = useState<HTMLElement | null>(null);
  const editors = useRef<(QueryEditorHandle | null)[]>([]);
  const exit = useDialogExit(props.onClosed);

  // 对话框自己的聚焦先跑，这里在它之后把焦点放进第一个字符串框
  useEffect(() => editors.current[0]?.focus(), []);

  const submit = async () => {
    if (!save.enabled || saving) return;
    setSaving(true);
    setFailed(false);
    if (await save.run()) return exit.close();
    setSaving(false);
    setFailed(true);
  };
  const insert = (item: ReferenceItem) => editors.current[active]?.insertReference(item);

  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, data) => {
        if (!data.open && !saving) exit.close();
      }}
    >
      <DialogSurface
        className={mergeClasses(styles.surface, overrides.surface)}
        data-pattern-dialog={props.kind}
      >
        <DialogBody>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogContent className={styles.content}>
            <div className={styles.layout}>
              <div className={styles.form}>
                {fields.map((field, index) => (
                  <div key={field.label} className={styles.field}>
                    <div className={styles.fieldHead}>
                      <Label>{field.label}</Label>
                      <div className={styles.headTools}>
                        {index === 0 && (
                          <>
                            <Tooltip content={t('query.syntax.reference')} relationship="label">
                              <Button
                                ref={setReferenceButton}
                                className={overrides.reference}
                                appearance="subtle"
                                size="small"
                                icon={<BookInformation20Regular />}
                                aria-expanded={referenceOpen}
                                onClick={() => setReferenceOpen((open) => !open)}
                              />
                            </Tooltip>
                            <SyntaxReferencePanel
                              open={referenceOpen}
                              pinned={pinned}
                              target={referenceButton}
                              align="end"
                              playcountMissing={props.playcountMissing}
                              onClose={() => setReferenceOpen(false)}
                              onPinned={setPinned}
                              onInsert={insert}
                            />
                          </>
                        )}
                        {field.tools}
                        <QueryCopyButton text={field.value} label={t('query.patternCopy')} />
                      </div>
                    </div>
                    <QueryEditor
                      value={field.value}
                      kind="sort"
                      label={field.label}
                      placeholder={field.placeholder}
                      invalid={field.invalid}
                      playcountMissing={props.playcountMissing}
                      minRows={field.minRows}
                      maxRows={field.maxRows}
                      handle={(handle) => {
                        editors.current[index] = handle;
                      }}
                      onChange={field.onChange}
                      onSubmit={() => void submit()}
                      onFocus={() => setActive(index)}
                    />
                  </div>
                ))}
                {props.extra}
                <PreviewList view={props.preview} />
              </div>
              <aside className={styles.column}>
                <SyntaxReferenceColumn
                  playcountMissing={props.playcountMissing}
                  only={PATTERN_GROUPS}
                  onInsert={insert}
                />
              </aside>
            </div>
          </DialogContent>
          <DialogActions fluid className={overrides.actions}>
            {failed && save.failure && (
              <span className={styles.failure} role="alert">
                {save.failure}
              </span>
            )}
            <div className={styles.buttons}>
              <Button
                className={overrides.action}
                appearance="primary"
                disabled={!save.enabled || saving}
                onClick={() => void submit()}
                data-pattern-save
              >
                {save.label}
              </Button>
              <Button
                className={mergeClasses(controls.field, overrides.action)}
                appearance="secondary"
                disabled={saving}
                onClick={exit.close}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** 示例一节：标题旁的转圈、一行错误，或一行一个对象 */
function PreviewList({ view }: { readonly view: PatternPreviewView }) {
  const t = useAtomValueRawSync(translateAtom);
  if (view === null) return null;
  return (
    <section
      className={styles.preview}
      aria-label={t('query.patternPreview')}
      role="status"
      data-pattern-preview
    >
      <div className={styles.previewHead}>
        {t('query.patternPreview')}
        {view === 'loading' && (
          <Spinner size="tiny" aria-label={t('query.patternPreviewLoading')} />
        )}
      </div>
      {(view === 'invalid' || view === 'failed') && (
        <span className={styles.error}>
          <ErrorCircle16Regular />
          {t(view === 'invalid' ? 'query.patternInvalid' : 'query.patternPreviewFailed')}
        </span>
      )}
      {typeof view === 'object' && (
        <dl className={styles.rows}>
          {view.map((sample) => (
            <div key={sample.key} className={styles.row} data-pattern-sample>
              <dt className={styles.name}>{sample.name}</dt>
              <dd className={styles.value}>{sample.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
