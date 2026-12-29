import { Body1, Button, Spinner } from '@fluentui/react-components';
import { ArrowClockwise20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { DURATION_MS } from '../motion/timing.ts';
import { mainHistoryAtom, historyKey } from '../nav/navHistory.ts';
import { START_PLACE, type PageProps } from '../nav/places.ts';
import { focusOnOtherSurface } from '../nav/surfaceFocus.ts';
import { useCommand } from '../nav/useCommand.ts';
import { PageEntryContext } from '../nav/usePageSnapshot.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import styles from './DeferredPage.module.css';

interface PageStatusProps {
  readonly failed?: boolean;
  readonly delay?: boolean;
}

function PageStatus({ failed = false, delay = false }: PageStatusProps) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const store = useStore();
  const history = useService(historyKey);
  const entry = useContext(PageEntryContext);
  // 旧页面还在时，短暂等待不闪现进度提示。Esc 从切换地点起就能返回
  const [visible, setVisible] = useState(
    () => !delay || !store.get(mainHistoryAtom).arrival || store.get(reducedMotionAtom),
  );
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(() => setVisible(true), DURATION_MS.fast);
    return () => clearTimeout(timer);
  }, [visible]);
  useCommand({
    id: 'page.loading.leave',
    layer: 'overlay',
    keys: [{ key: 'Escape' }],
    enabled: () => store.get(mainHistoryAtom).entry === entry && !focusOnOtherSurface(null),
    run: () => {
      if (!history.back()) history.navigate(START_PLACE);
    },
  });
  if (!visible) return null;
  return (
    <div
      className={styles.root}
      data-page-loading={failed ? 'failed' : 'pending'}
      role={failed ? 'alert' : undefined}
    >
      {failed ? (
        <>
          <Body1>{t('page.loadFailed')}</Body1>
          <Button
            className={viewControls.field}
            icon={<ArrowClockwise20Regular />}
            onClick={() => location.reload()}
          >
            {t('page.reload')}
          </Button>
        </>
      ) : (
        <Spinner size="small" label={t('page.loading')} />
      )}
    </div>
  );
}

function PageLoadFailure() {
  return <PageStatus failed />;
}

function PageReady({
  shown,
  children,
}: {
  readonly shown: RefObject<boolean>;
  readonly children: ReactNode;
}) {
  useLayoutEffect(() => {
    shown.current = true;
  }, [shown]);
  return children;
}

type PageComponent = ComponentType<PageProps>;

/** 页面模块首次进入时加载；导入失败留在当前页面，由用户重新加载主题恢复 */
export function deferPage(load: () => Promise<PageComponent>): PageComponent {
  const Page = lazy(() =>
    load()
      .then((component) => ({ default: component }))
      .catch(() => ({ default: PageLoadFailure })),
  );
  return pageWithStatus(() => Page);
}

/**
 * 预载和打开共用一次导入。页面就绪时直接挂载，避免 Suspense 显示占位后延迟提交入场动画。
 * Vite 会跳过已经请求过的样式表，即使上次加载失败。失败结果保留到重新加载主题，打开页面时才提示
 */
export function preloadablePage(load: () => Promise<PageComponent>) {
  let loaded: PageComponent | null = null;
  let request: Promise<PageComponent> | undefined;

  function preload() {
    request ??= load()
      .catch(() => PageLoadFailure)
      .then((component) => {
        loaded = component;
        return component;
      });
    return request;
  }

  function usePage(current: boolean) {
    const [Page, setPage] = useState(() => loaded);
    useEffect(() => {
      if (!current || Page) return;
      let active = true;
      void preload().then((component) => {
        if (active) setPage(() => component);
      });
      return () => {
        active = false;
      };
    }, [current, Page]);
    return Page;
  }

  return { Page: pageWithStatus(usePage), preload };
}

function pageWithStatus(usePage: (current: boolean) => PageComponent | null): PageComponent {
  return function DeferredPage(props: PageProps) {
    const entry = useContext(PageEntryContext);
    const current = useAtomValueRawSync(mainHistoryAtom).entry === entry;
    const shown = useRef(false);
    const Page = usePage(current);
    // 已显示的页面保留退场；尚未显示就离开时，不让迟到的 Portal 或页面副作用重新挂载
    if (!current && !shown.current) return null;
    if (!Page) return <PageStatus delay />;
    return (
      <Suspense fallback={<PageStatus />}>
        <PageReady shown={shown}>
          <Page {...props} />
        </PageReady>
      </Suspense>
    );
  };
}
