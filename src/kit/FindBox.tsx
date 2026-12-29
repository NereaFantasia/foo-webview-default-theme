import { SearchBox, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Search16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ComponentProps } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';

const useStyles = makeStyles({ small: { paddingLeft: tokens.spacingHorizontalS } });

export type FindBoxProps = Omit<
  ComponentProps<typeof SearchBox>,
  'appearance' | 'aria-label' | 'dismiss' | 'onChange' | 'placeholder'
> & {
  /** 占位文字，也是无障碍名称 */
  readonly label: string;
  onText(text: string): void;
};

/** 查找与筛选框：放大镜在前，有字时末尾出清除键 */
export function FindBox({ label, onText, className, ...props }: FindBoxProps) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const classes = useStyles();
  return (
    <SearchBox
      contentBefore={<Search16Regular />}
      {...props}
      className={mergeClasses(controls.search, props.size === 'small' && classes.small, className)}
      aria-label={label}
      placeholder={label}
      dismiss={{ 'aria-label': t('query.clear') }}
      onChange={(_, data) => onText(data.value)}
    />
  );
}
