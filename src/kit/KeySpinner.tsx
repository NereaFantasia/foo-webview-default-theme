import { makeStyles, Spinner } from '@fluentui/react-components';

// 颜色随所在的键：主播放键、压暗的封面与普通曲目行的图标色各不相同
const useStyles = makeStyles({
  spinner: {
    color: 'inherit',
    backgroundColor: 'color-mix(in srgb, currentcolor 30%, transparent)',
  },
});

/** 播放键等待起播时代替图标的转圈，边长 16 像素。名称由所在的键给出，对读屏隐藏 */
export function KeySpinner() {
  const classes = useStyles();
  return <Spinner size="extra-tiny" aria-hidden spinner={{ className: classes.spinner }} />;
}
