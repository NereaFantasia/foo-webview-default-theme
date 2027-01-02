import { MusicNote220Regular, PulseSquare20Regular, Server20Regular } from '@fluentui/react-icons';
import { FadeImage } from '../kit/FadeImage.tsx';
import type { MusicModule } from '../playback/musicComponents.ts';
import bilibiliLogo from './module-logos/bilibili.webp';
import kugouLogo from './module-logos/kugou.webp';
import ncmLogo from './module-logos/ncm.webp';
import qqLogo from './module-logos/qq.webp';
import styles from './ModuleIcon.module.css';

const LOGOS: Readonly<Partial<Record<MusicModule, string>>> = {
  ncm: ncmLogo,
  qq: qqLogo,
  kugou: kugouLogo,
  bilibili: bilibiliLogo,
};

/**
 * 平台的 LOGO 随主题带，不用来源包给的地址：没装的模块读不到那份地址，向平台官网取图也会在用户选定之前
 * 就发出请求。其余的用图标
 */
export function ModuleIcon({ module }: { readonly module: MusicModule }) {
  const logo = LOGOS[module];
  if (logo) return <FadeImage className={styles.logo} src={logo} alt="" draggable={false} />;
  if (module === 'beats') return <PulseSquare20Regular />;
  return module === 'apple' ? <MusicNote220Regular /> : <Server20Regular />;
}
