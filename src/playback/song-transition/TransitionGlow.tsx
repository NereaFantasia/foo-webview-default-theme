import { useRef } from 'react';
import type { TransitionCue } from './transitionCue.ts';
import styles from './TransitionGlow.module.css';
import { useTransitionMotion } from './useTransitionMotion.ts';

/** 扫动的亮条与停在填色前沿的亮条；光晕与线上各画一份 */
function Bands({ light }: { readonly light: string | undefined }) {
  return (
    <div className={styles.bands}>
      <div className={styles.mover} data-light="sweep">
        <div className={light} data-song="from" data-light="sweepLight" />
      </div>
      <div className={styles.mover} data-light="front">
        <div className={light} data-song="to" data-light="frontLight" />
      </div>
    </div>
  );
}

/**
 * 智能过渡时画在进度线上的光，盖住换曲时进度的跳变。铺满所在的定位盒，那一层要与线同宽同高并自成层叠上下文：
 * 光晕垫在线的后面
 */
export function TransitionGlow({ cue }: { readonly cue: TransitionCue }) {
  const root = useRef<HTMLDivElement>(null);
  useTransitionMotion(root, cue);
  return (
    <div ref={root} className={styles.root} data-transition-glow aria-hidden>
      <div className={styles.sky}>
        <div className={styles.halos}>
          <div className={styles.halo} data-song="from" data-light="haloFrom" />
          <div className={styles.halo} data-song="to" data-light="haloTo" />
        </div>
        <Bands light={styles.glow} />
      </div>
      <div className={styles.line}>
        <div className={styles.fill} data-song="from" data-light="lineFrom" />
        <div className={styles.fill} data-song="to" data-light="lineTo" />
        <Bands light={styles.band} />
      </div>
    </div>
  );
}
