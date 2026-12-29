import {
  CommentText20Filled,
  CommentText20Regular,
  History20Filled,
  History20Regular,
  MusicNote2Play20Filled,
  MusicNote2Play20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { KeyTray, type TrayKey } from '../scene/KeyTray.tsx';
import { sceneStateAtom } from '../scene/sceneActions.ts';
import { SceneCenteredContext, useSceneActions } from '../scene/sceneContext.ts';
import type { SidebarPage } from '../scene/sceneState.ts';

/**
 * 侧栏的页面键：歌词、队列与播放历史，放在右上角。点没亮的键展开侧栏并切到那一页；点亮着的键收起侧栏，
 * 封面回到居中。侧栏收着时没有键亮
 */
export function Tabs() {
  const t = useAtomValueRawSync(translateAtom);
  const actions = useSceneActions();
  const { page } = useAtomValueRawSync(sceneStateAtom);
  const centered = useContext(SceneCenteredContext);
  const keys: readonly TrayKey<SidebarPage>[] = [
    {
      value: 'lyrics',
      label: t('rightCard.page.lyrics'),
      regular: <CommentText20Regular />,
      filled: <CommentText20Filled />,
    },
    {
      value: 'queue',
      label: t('rightCard.page.queue'),
      regular: <MusicNote2Play20Regular />,
      filled: <MusicNote2Play20Filled />,
    },
    {
      value: 'history',
      label: t('immersive.page.history'),
      regular: <History20Regular />,
      filled: <History20Filled />,
    },
  ];
  return (
    <KeyTray
      label={t('immersive.sidebar')}
      keys={keys}
      lit={centered ? null : page}
      mark="data-sidebar-page"
      element="sidebar-keys"
      onPress={(value) => {
        if (!centered && value === page) {
          actions.setSidebar('closed');
          return;
        }
        // 没有歌词时侧栏自动收起，只切页打不开它，所以收着时强制展开
        if (centered) actions.openPage(value);
        else actions.selectPage(value);
      }}
    />
  );
}
