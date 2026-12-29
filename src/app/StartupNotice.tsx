import { Button, FluentProvider, makeStyles, tokens } from '@fluentui/react-components';
import { Checkmark16Regular, Copy16Regular } from '@fluentui/react-icons';
import { useEffect, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { BUILTIN_MESSAGES, createTranslate, resolveBuiltin } from '../i18n/translate.ts';
import { runtimeLogReport } from '../settings/about.ts';
import { useCopyAction } from '../settings/useCopyAction.ts';
import { darkTheme, lightTheme } from '../theme/themes.ts';
import styles from './StartupNotice.module.css';

const useStyles = makeStyles({
  provider: {
    backgroundColor: 'transparent',
    fontFamily: `'Segoe UI Variable', ${tokens.fontFamilyBase}, 'Microsoft YaHei UI', sans-serif`,
  },
});

/** 主界面不能显示时的几种说明；等待中的步骤由页面里的等待层显示 */
export type StartupNoticeState =
  | 'panel'
  | 'failed'
  | 'startFailed'
  | 'panelUnconfirmed'
  /** 界面已打开，渲染出错后被 React 整个卸掉 */
  | 'crashed';

const TEXT = {
  panel: ['startup.panelTitle', 'startup.panelDetail'],
  failed: ['startup.failedTitle', 'startup.failedDetail'],
  startFailed: ['startup.startFailedTitle', 'startup.startFailedDetail'],
  panelUnconfirmed: ['startup.panelTitle', 'startup.panelCountFailed'],
  crashed: ['startup.crashedTitle', 'startup.crashedDetail'],
} as const satisfies Readonly<Record<StartupNoticeState, readonly [MessageKey, MessageKey]>>;

export interface StartupNoticeProps {
  readonly state: StartupNoticeState;
  readonly onRetry: () => void;
  readonly onCommitted?: () => void;
}

/** 只使用系统深浅与浏览器语言，不为说明页读取或写入偏好：显示时业务服务可能还没启动 */
export function StartupNotice({ state, onRetry, onCommitted }: StartupNoticeProps) {
  useEffect(() => {
    onCommitted?.();
  }, [onCommitted]);
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const classes = useStyles();
  const { outcome, copy } = useCopyAction();
  const locale = resolveBuiltin(navigator.language);
  const t = createTranslate(BUILTIN_MESSAGES[locale], {});
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setDark(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const [title, detail] = TEXT[state];
  return (
    <FluentProvider theme={dark ? darkTheme : lightTheme} className={classes.provider}>
      <main className={styles.root} data-startup-state={state}>
        <section className={styles.message}>
          <h1 className={styles.title}>{t(title)}</h1>
          <p className={styles.detail}>{t(detail)}</p>
          {state !== 'panel' && (
            <div className={styles.actions}>
              {state !== 'failed' && (
                // 重新加载会清掉内存里的日志，复制放在它前面
                <Button
                  appearance="outline"
                  icon={outcome === 'copied' ? <Checkmark16Regular /> : <Copy16Regular />}
                  onClick={() => void copy(runtimeLogReport(null))}
                >
                  {t(
                    outcome === 'copied'
                      ? 'startup.copied'
                      : outcome === 'failed'
                        ? 'startup.copyFailed'
                        : 'startup.copy',
                  )}
                </Button>
              )}
              <Button appearance="primary" onClick={onRetry}>
                {t(state === 'failed' ? 'startup.retry' : 'startup.reload')}
              </Button>
            </div>
          )}
        </section>
      </main>
    </FluentProvider>
  );
}
