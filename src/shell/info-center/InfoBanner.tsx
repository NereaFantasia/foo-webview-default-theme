import { Button, makeStyles, mergeClasses } from '@fluentui/react-components';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef } from 'react';
import { infoBannerAtom, infoCenterKey } from '../../host/infoCenter.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { NoticeIcon } from '../../kit/NoticeIcon.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { usePresence } from '../../kit/usePresence.ts';
import { useRetained } from '../../kit/useRetained.ts';
import { useService } from '../../kit/useService.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { steadyLegs } from '../../motion/steadyText.ts';
import { CURVE, DURATION_MS } from '../../motion/timing.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useFloatSurface } from '../../theme/MenuSurface.tsx';
import { infoDetail, infoTitle } from './infoText.ts';
import styles from './InfoBanner.module.css';
import { useInfoActions } from './useInfoActions.ts';

const useStyles = makeStyles({
  action: { flexShrink: 0, minWidth: 'auto', whiteSpace: 'nowrap' },
  dismiss: { flexShrink: 0 },
});

/**
 * 严重问题的横幅，浮在内容卡顶部、导航行下面。它占的高度写进内容卡的 `--banner-inset`，各页按它让位；页面随之平移到
 * 新位置，不逐帧重排。要紧跟在页面后面，作它的下一个兄弟
 */
export function InfoBanner() {
  const t = useAtomValueRawSync(translateAtom);
  const [current] = useAtomValueRawSync(infoBannerAtom);
  const message = useRetained(current);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const service = useService(infoCenterKey);
  const actionsOf = useInfoActions();
  const classes = useStyles();
  const controls = useViewControlStyles();
  const surface = useFloatSurface();
  const bar = useRef<HTMLDivElement>(null);
  const inset = useRef(0);
  const { mounted, phase } = usePresence(current !== undefined, reduced ? 0 : DURATION_MS.fast);
  const shown = mounted && phase !== 'leave';

  useLayoutEffect(() => {
    const element = bar.current;
    const card = element?.parentElement;
    if (!element || !card || !shown) return;
    const page = element.previousElementSibling;
    const move = (to: number, ms: number) => {
      const from = inset.current;
      inset.current = to;
      if (to) card.style.setProperty('--banner-inset', `${to}px`);
      else card.style.removeProperty('--banner-inset');
      if (reduced || from === to || !(page instanceof HTMLElement)) return;
      const legs = steadyLegs(page, [
        {
          keyframes: [{ transform: `translateY(${from - to}px)` }, { transform: 'none' }],
          options: { duration: ms, easing: CURVE.decelerateMid.timing },
        },
      ]);
      for (const { keyframes, options } of legs) page.animate(keyframes, options);
    };
    // 窄窗里文字折行，高度随宽度变
    const observer = new ResizeObserver(() =>
      move(
        element.offsetHeight + Number.parseFloat(getComputedStyle(element).marginTop),
        DURATION_MS.normal,
      ),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      move(0, DURATION_MS.fast);
    };
  }, [shown, reduced]);

  if (!mounted || !message) return null;
  const [action] = actionsOf(message.kind);
  const detail = infoDetail(t, message);
  return (
    <div
      ref={bar}
      role="alert"
      className={mergeClasses(surface.className, styles.bar)}
      style={surface.style}
      data-info-banner={message.kind}
      data-leaving={phase === 'leave' || undefined}
    >
      <NoticeIcon intent="error" />
      <span className={styles.text}>
        <strong className={styles.title}>{infoTitle(t, message)}</strong>
        {detail && <span className={styles.detail}>{detail}</span>}
      </span>
      {action && (
        <Button
          className={mergeClasses(controls.field, classes.action)}
          disabledFocusable={message.busy && !action.leaves}
          onClick={() => action.run()}
        >
          {t(action.label)}
        </Button>
      )}
      <Tooltip content={t('common.dismiss')} relationship="label">
        <Button
          appearance="subtle"
          className={mergeClasses(controls.icon, classes.dismiss)}
          icon={<Dismiss16Regular />}
          onClick={() => service.closeBanner()}
        />
      </Tooltip>
    </div>
  );
}
