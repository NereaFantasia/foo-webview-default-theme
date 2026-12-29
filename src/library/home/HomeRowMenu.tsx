import { Edit16Regular, EyeOff16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useState, type RefObject } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ContextMenu } from '../../kit/context-menu/ContextMenu.tsx';
import type { TablePoint } from '../../table/tableItems.ts';
import { useHomeServices } from './homeContext.ts';
import {
  HOME_ALWAYS_SHOWN,
  homeSectionOf,
  showHomeSection,
  type HomeSection,
} from './homeSections.ts';

/** 首页行标题上的右键菜单：关闭这一行，或打开编辑面板。`root` 是首页，打开菜单时只重画这里 */
export function HomeRowMenu({ root }: { readonly root: RefObject<HTMLElement | null> }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const home = useHomeServices();
  const [target, setTarget] = useState<{
    readonly section: HomeSection;
    readonly at: TablePoint;
  } | null>(null);
  useEffect(() => {
    const page = root.current;
    if (!page) return;
    const open = (event: MouseEvent) => {
      const head = event.target instanceof Element && event.target.closest('[data-home-head]');
      if (!head || event.defaultPrevented) return;
      const row = head.closest<HTMLElement>('[data-home-section]');
      const section = homeSectionOf(row?.dataset.homeSection ?? '');
      if (!section) return;
      event.preventDefault();
      const box = head.getBoundingClientRect();
      setTarget({
        section,
        at: { x: event.clientX || box.left, y: event.clientY || box.bottom },
      });
    };
    page.addEventListener('contextmenu', open);
    return () => page.removeEventListener('contextmenu', open);
  }, [root]);
  const section = target?.section;
  return (
    <ContextMenu
      headless
      at={target?.at ?? null}
      title={t('home.edit')}
      targetKey={section ?? ''}
      backLabel={t('context.back')}
      onClose={() => setTarget(null)}
      items={[
        ...(section && section !== HOME_ALWAYS_SHOWN
          ? [
              {
                kind: 'command' as const,
                id: 'hide',
                label: t('home.hideTemplate'),
                icon: <EyeOff16Regular />,
                onSelect: () => showHomeSection(store, section, false),
              },
            ]
          : []),
        {
          kind: 'command',
          id: 'edit',
          label: t('home.edit'),
          icon: <Edit16Regular />,
          onSelect: () => home.edit(true),
        },
      ]}
    />
  );
}
