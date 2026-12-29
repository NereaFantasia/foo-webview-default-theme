import { makeStyles, tokens } from '@fluentui/react-components';
import { Globe16Regular } from '@fluentui/react-icons';
import { FadeImage } from '../kit/FadeImage.tsx';

const useStyles = makeStyles({
  // 带字标的横图裁成方形时留左边的图形，与账号卡的平台 LOGO 一致
  logo: {
    display: 'block',
    width: '16px',
    height: '16px',
    borderRadius: tokens.borderRadiusSmall,
    objectFit: 'cover',
    objectPosition: 'left center',
  },
});

/** 来源包给了 LOGO 的平台画 LOGO，经 lxserver 的平台没有，用通用图标占同一个位置 */
export function PlatformMark({ logo }: { readonly logo: string | null }) {
  const styles = useStyles();
  return logo ? (
    <FadeImage className={styles.logo} src={logo} alt="" draggable={false} />
  ) : (
    <Globe16Regular />
  );
}
