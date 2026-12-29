import {
  MenuDivider,
  MenuItem,
  MenuList,
  MenuTrigger,
  ToolbarButton,
  mergeClasses,
} from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import {
  ArrowClockwise16Regular,
  DocumentText16Regular,
  Edit16Regular,
  Library16Regular,
  MoreHorizontal16Regular,
  Play16Regular,
  QuestionCircle16Regular,
  Subtitles16Regular,
  Window16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { HostMenuList, menuCheckProps } from '../kit/HostMenuList.tsx';
import { Menu } from '../motion/Surfaces.tsx';
import { MenuSurface } from '../theme/MenuSurface.tsx';
import { mainMenuAtom, mainMenuKey } from './mainMenu.ts';
import type { MenuNode } from '../host/menuNodes.ts';
import { useService } from '../kit/useService.ts';
import { MiniPlayerMenuItem } from './miniplayer/MiniPlayerMenuItem.tsx';
import { DesktopLyricsMenu } from '../lyrics/desktop/DesktopLyricsMenu.tsx';

/** 六个标准根的图标。宿主的根没有稳定标识，按名称认：英文版与中文版各一种写法，插件自建的根没有图标 */
const ROOT_ICONS: ReadonlyMap<string, ReactElement> = new Map(
  [
    { names: ['File', '文件'], icon: <DocumentText16Regular /> },
    { names: ['Edit', '编辑'], icon: <Edit16Regular /> },
    { names: ['View', '视图'], icon: <Window16Regular /> },
    { names: ['Playback', '播放'], icon: <Play16Regular /> },
    { names: ['Library', '媒体库'], icon: <Library16Regular /> },
    { names: ['Help', '帮助'], icon: <QuestionCircle16Regular /> },
  ].flatMap(({ names, icon }) => names.map((name) => [name, icon] as const)),
);
const rootIcon = (node: MenuNode) => ROOT_ICONS.get(node.label ?? '');

export interface MainMenuButtonProps {
  className?: string;
}

/**
 * 标题栏的 ⋯：上段是主题自己的命令，下段是 fb2k 主菜单的各个根，默认隐藏的命令收进末尾的「更多」
 * 每次打开都重读一次，先显示手上这份，新的到了再换，不挡着菜单打开
 */
export function MainMenuButton({ className }: MainMenuButtonProps) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const menu = useAtomValueRawSync(mainMenuAtom);
  const mainMenu = useService(mainMenuKey);
  const run = (node: MenuNode) => void mainMenu.run(node);
  const empty = menu.roots.length === 0;
  const unreadable = empty && menu.failure === 'read';
  return (
    <Menu
      origin="trigger"
      {...menuCheckProps(menu.roots)}
      onOpenChange={(_, data) => data.open && void mainMenu.refresh()}
    >
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('menu.trigger')} relationship="label">
          <ToolbarButton
            className={mergeClasses(viewControls.icon, className)}
            icon={<MoreHorizontal16Regular />}
            disabled={menu.status !== 'connected'}
            data-menu="main"
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          <MiniPlayerMenuItem />
          <DesktopLyricsMenu>
            <MenuItem icon={<Subtitles16Regular />}>{t('desktopLyrics.title')}</MenuItem>
          </DesktopLyricsMenu>
          <MenuItem icon={<ArrowClockwise16Regular />} onClick={mainMenu.reload}>
            {t('menu.reloadUi')}
          </MenuItem>
          <MenuDivider />
        </MenuList>
        {unreadable ? (
          <MenuList>
            <MenuItem disabled>{t('menu.readFailed')}</MenuItem>
            <MenuItem onClick={mainMenu.retry}>{t('menu.retry')}</MenuItem>
          </MenuList>
        ) : (
          <HostMenuList nodes={menu.roots} onRun={run} iconOf={rootIcon}>
            {/* 根为空时给一条置灰的项，不弹空浮层：首读还没回来是「正在读取」，读到了空树才是「没有」。 */}
            {empty && (
              <MenuItem disabled>{t(menu.loaded ? 'menu.empty' : 'menu.loading')}</MenuItem>
            )}
            {menu.tucked.length > 0 && (
              <Menu {...menuCheckProps(menu.tucked)}>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem icon={<MoreHorizontal16Regular />}>{t('common.more')}</MenuItem>
                </MenuTrigger>
                <MenuSurface>
                  <HostMenuList nodes={menu.tucked} onRun={run} iconOf={rootIcon} />
                </MenuSurface>
              </Menu>
            )}
          </HostMenuList>
        )}
      </MenuSurface>
    </Menu>
  );
}
