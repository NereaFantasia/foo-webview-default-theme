import { makeStyles, mergeClasses } from '@fluentui/react-components';
import { useKeyTrayVarStyles } from '../../theme/keyTray.ts';
import { ACRYLIC_FILTER, ACRYLIC_SOLID_FILL } from './acrylic.ts';

const SOLID = `color-mix(in srgb, var(--accent) 14%, ${ACRYLIC_SOLID_FILL})`;
const PLAIN = {
  '--capsule-filter': 'none',
  '--key-float-fill': SOLID,
  '--key-panel-fill': SOLID,
} as const;

const useStyles = makeStyles({
  size: { '--nav-key-size': '40px', '--nav-glyph-size': '22px' },
  acrylic: {
    '--capsule-filter': ACRYLIC_FILTER,
    '@media (prefers-reduced-transparency: reduce)': PLAIN,
  },
  solid: PLAIN,
});

/**
 * 沉浸视图里浮起的键与编辑面板取的变量，挂在视图根上：键比主窗的导航行大一档，托盘的配色随封面强调色，
 * 背景模糊由这里给出。
 * 背景降级（`degraded`）或减弱透明度时撤掉模糊，底换成近实底
 */
export function useKeySurface(scheme: 'light' | 'dark', degraded: boolean): string {
  const vars = useKeyTrayVarStyles();
  const classes = useStyles();
  return mergeClasses(classes.size, vars[scheme], degraded ? classes.solid : classes.acrylic);
}
