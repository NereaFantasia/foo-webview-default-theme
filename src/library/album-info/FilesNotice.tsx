import { Caption1, makeStyles, tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';

/** 列出的文件数，其余只写数量 */
const LISTED = 3;

const useStyles = makeStyles({
  files: { color: tokens.colorNeutralForeground2, overflowWrap: 'anywhere' },
});

/** 有文件没写入或不会写入时的提示条，下面一行写是哪几个 */
export function FilesNotice({
  text,
  paths,
  className,
}: {
  readonly text: string;
  readonly paths: readonly string[];
  readonly className?: string | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const names = paths.slice(0, LISTED).map((path) => path.split(/[/\\]/).at(-1) ?? path);
  const listed = names.join(t('albumInfo.fileSeparator'));
  return (
    <PageNotice intent="warning" {...(className === undefined ? {} : { className })}>
      {text}
      <Caption1 block className={classes.files}>
        {paths.length > LISTED
          ? t('albumInfo.moreFiles', {
              names: listed,
              total: paths.length,
              rest: paths.length - LISTED,
            })
          : listed}
      </Caption1>
    </PageNotice>
  );
}
