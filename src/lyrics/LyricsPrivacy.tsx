import { makeStyles, tokens } from '@fluentui/react-components';
import { roleVar } from '../theme/roles.ts';
import { useLyricsPrivacy } from './useLyricsPrivacy.ts';

const useStyles = makeStyles({
  text: {
    maxInlineSize: '36ch',
    margin: 0,
    color: roleVar('text-muted'),
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    overflowWrap: 'anywhere',
  },
});

/** 开启在线歌词会发送哪些信息，写在开关或搜索键的旁边。`id` 供那个控件的 `aria-describedby` 引用 */
export function LyricsPrivacy({ id }: { readonly id?: string }) {
  const text = useLyricsPrivacy();
  const classes = useStyles();
  return (
    <p id={id} className={classes.text}>
      {text}
    </p>
  );
}
