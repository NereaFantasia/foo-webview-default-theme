import { ErrorCircle48Regular, Search48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { MusicClientFailureCode } from '../../playback/musicClient.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import { NcmSetupPanel, OnlineUnavailable } from '../search/online/OnlineEmpty.tsx';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { failureDetail } from './onlineFailure.ts';
import styles from './OnlineListStatus.module.css';

/** 在线列表页页头下面可以关掉的警告条：入队失败、对象菜单的动作失败之类，写 `notice` 那条文案 */
export function OnlineNotice({
  notice,
  onDismiss,
}: {
  readonly notice: MessageKey;
  onDismiss(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <PageNotice
      className={styles.notice}
      intent="warning"
      onDismiss={onDismiss}
      data-online-list-notice
    >
      {t(notice)}
    </PageNotice>
  );
}

/** 显示的是旧内容、这次更新失败时的页内警告条，带重试；`text` 写失败的对象与原因 */
export function OnlineStaleNotice({ text, retry }: { readonly text: string; retry(): void }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <PageNotice
      className={styles.notice}
      intent="warning"
      action={{ label: t('album.retry'), run: retry }}
      data-online-stale-notice
    >
      {text}
    </PageNotice>
  );
}

/**
 * 在线内容获取失败时的界面展示：网易云没装时展示安装面板，服务不可用展示重连面板。
 * 资源不存在且指定了 `missing` 时展示空状态提示，不提供重试；其余错误展示 `title`、错误原因与重试按钮。
 * `platform` 是请求的平台，错误原因写它；不给时只写 `title`
 */
export function OnlineFailureView({
  failure,
  retry,
  title,
  missing,
  platform,
}: {
  readonly failure: MusicClientFailureCode | null;
  retry(): void;
  readonly title: string;
  readonly missing?: string;
  readonly platform?: MusicPlatform;
}) {
  const t = useAtomValueRawSync(translateAtom);
  if (failure === 'not-installed' && (platform ?? 'wy') === 'wy')
    return <NcmSetupPanel onReady={retry} />;
  if (failure === 'backend-unavailable') return <OnlineUnavailable onRetry={retry} />;
  if (failure === 'not-found' && missing !== undefined)
    return <EmptyState data-online-empty icon={<Search48Regular />} title={missing} />;
  return (
    <EmptyState
      data-online-empty
      icon={<ErrorCircle48Regular />}
      title={title}
      detail={failure && platform ? failureDetail(failure, t, platform) : undefined}
      action={{ label: t('album.retry'), run: retry }}
    />
  );
}
