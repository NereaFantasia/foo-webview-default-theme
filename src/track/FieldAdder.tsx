import { Button, makeStyles, mergeClasses, Option } from '@fluentui/react-components';
import { Add16Regular } from '@fluentui/react-icons';
import { useRef, useState, type KeyboardEvent } from 'react';
import type { Translate } from '../i18n/translate.ts';
import { ScrollCombobox } from '../kit/ScrollCombobox.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import styles from './FieldAdder.module.css';
import { isTagName } from './tagEdits.ts';

/** 「添加字段」列出的常用字段，按常见的填写次序 */
const COMMON_FIELDS = [
  'TITLE',
  'ARTIST',
  'ALBUM',
  'ALBUM ARTIST',
  'DATE',
  'GENRE',
  'TRACKNUMBER',
  'TOTALTRACKS',
  'DISCNUMBER',
  'TOTALDISCS',
  'COMPOSER',
  'LYRICIST',
  'ARRANGER',
  'PERFORMER',
  'CONDUCTOR',
  'PRODUCER',
  'REMIXER',
  'LABEL',
  'CATALOGNUMBER',
  'BPM',
  'ISRC',
  'COMMENT',
  'LYRICS',
];
const LIST_HEIGHT = 280;

const useStyles = makeStyles({
  add: { minWidth: '0', width: '200px' },
});

const keyOf = (name: string) => name.toUpperCase();

/** 「添加字段」：可以选常用的，也可以自己填名称。没填名称就按下时展开常用字段；已有这个字段时把焦点移过去 */
export function FieldAdder({
  names,
  disabled,
  t,
  onAdd,
  suggestions = COMMON_FIELDS,
}: {
  readonly names: readonly string[];
  readonly disabled: boolean;
  readonly t: Translate;
  readonly onAdd: (name: string) => void;
  /** 下拉里列出的字段名 */
  readonly suggestions?: readonly string[];
}) {
  const controls = useViewControlStyles();
  const classes = useStyles();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const taken = new Set(names.map(keyOf));
  const typed = keyOf(text.trim());
  const options = suggestions.filter((name) => !taken.has(name) && name.includes(typed));
  const invalid = typed !== '' && !isTagName(typed);
  const add = (name: string) => {
    if (!isTagName(name)) return;
    setText('');
    onAdd(name.trim());
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // 列表里有选中项时由下拉框自己处理
    if (event.key !== 'Enter' || (event.defaultPrevented && options.length > 0)) return;
    // 不让回车提交整张表单
    event.preventDefault();
    add(typed);
  };
  return (
    <span className={styles.adder}>
      <ScrollCombobox
        inputRef={input}
        className={mergeClasses(classes.add, controls.field)}
        freeform
        aria-label={t('tagEdit.fieldName')}
        aria-invalid={invalid || undefined}
        placeholder={t('tagEdit.fieldName')}
        disabled={disabled}
        value={text}
        selectedOptions={[]}
        open={open && options.length > 0}
        onOpenChange={(_, data) => setOpen(data.open)}
        listboxMaxHeight={LIST_HEIGHT}
        onChange={(event) => setText(event.target.value)}
        onOptionSelect={(_, data) => {
          if (data.optionValue) add(data.optionValue);
        }}
        onKeyDown={onKeyDown}
      >
        {options.map((name) => (
          <Option key={name} value={name}>
            {name}
          </Option>
        ))}
      </ScrollCombobox>
      <Button
        className={controls.field}
        icon={<Add16Regular />}
        disabled={disabled || invalid}
        onClick={() => {
          if (typed) return add(typed);
          // 单击输入框展开列表，列表的位置由它自己定
          input.current?.focus();
          input.current?.click();
        }}
      >
        {t('tagEdit.addField')}
      </Button>
      {invalid && (
        <span className={styles.invalid} role="alert">
          {t('tagEdit.badName')}
        </span>
      )}
    </span>
  );
}
