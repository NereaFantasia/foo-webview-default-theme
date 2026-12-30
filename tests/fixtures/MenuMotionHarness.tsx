import {
  Button,
  CounterBadge,
  FluentProvider,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  PopoverTrigger,
} from '@fluentui/react-components';
import { Play16Regular } from '@fluentui/react-icons';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { Menu, Popover } from '../../src/motion/Surfaces.tsx';
import { MenuSurface } from '../../src/theme/MenuSurface.tsx';
import { KeyPopoverSurface } from '../../src/theme/PopoverSurface.tsx';
import { darkTheme, lightTheme } from '../../src/theme/themes.ts';

/** 几种键各带一个没有指定来处的菜单或浮层 */
const KEYS = [
  { name: 'icon', icon: <Play16Regular /> },
  {
    name: 'badge',
    icon: (
      <>
        <Play16Regular />
        <CounterBadge count={3} size="small" />
      </>
    ),
  },
  { name: 'text', icon: <Play16Regular />, text: '排序' },
  { name: 'context', icon: <Play16Regular />, context: true },
];

function KeyMenus() {
  return (
    <FluentProvider theme={darkTheme}>
      {KEYS.map(({ name, icon, text, context }, index) => (
        <Menu key={name} openOnContext={context ?? false}>
          <MenuTrigger disableButtonEnhancement>
            <Button
              data-key={name}
              icon={icon}
              style={{ position: 'fixed', top: 150, left: 100 + index * 250 }}
            >
              {text}
            </Button>
          </MenuTrigger>
          <MenuSurface data-menu-of={name}>
            <MenuList>
              <MenuItem>播放</MenuItem>
              <MenuItem>发送到</MenuItem>
            </MenuList>
          </MenuSurface>
        </Menu>
      ))}
      {['', '视图'].map((text, index) => (
        <Popover key={text} positioning="below-start" trapFocus>
          <PopoverTrigger disableButtonEnhancement>
            <Button
              data-key={text ? 'popover-text' : 'popover-icon'}
              icon={<Play16Regular />}
              style={{ position: 'fixed', top: 400, left: 100 + index * 250 }}
            >
              {text || undefined}
            </Button>
          </PopoverTrigger>
          <KeyPopoverSurface data-menu-of={text ? 'popover-text' : 'popover-icon'}>
            <Button>恢复默认显示</Button>
          </KeyPopoverSurface>
        </Popover>
      ))}
    </FluentProvider>
  );
}

export function MenuMotionHarness() {
  const params = new URLSearchParams(location.search);
  if (params.has('keys')) return <KeyMenus />;
  return <MainMenuHarness params={params} />;
}

function MainMenuHarness({ params }: { readonly params: URLSearchParams }) {
  const up = params.has('up');
  const left = params.has('left');
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <FluentProvider theme={params.has('light') ? lightTheme : darkTheme}>
      <output data-count>{count}</output>
      <Menu
        open={open}
        onOpenChange={(_, data) => flushSync(() => setOpen(data.open))}
        positioning={{ position: up ? 'above' : 'below', align: 'start' }}
      >
        <MenuTrigger disableButtonEnhancement>
          <Button
            data-trigger
            style={{
              position: 'fixed',
              top: up ? 650 : 150,
              left: params.has('edge') ? 1100 : left ? 750 : 150,
            }}
          >
            菜单
          </Button>
        </MenuTrigger>
        <MenuSurface data-primary>
          <MenuList>
            <MenuItem icon={<Play16Regular />} onClick={() => setCount(count + 1)}>
              播放
            </MenuItem>
            <Menu
              defaultCheckedValues={{ target: ['one'] }}
              positioning={{ position: left ? 'before' : 'after', align: up ? 'bottom' : 'top' }}
            >
              <MenuTrigger disableButtonEnhancement>
                <MenuItem data-subtrigger>发送到</MenuItem>
              </MenuTrigger>
              <MenuSurface data-child>
                <MenuList>
                  <MenuItem onClick={() => setCount(count + 1)}>新建播放列表</MenuItem>
                  <MenuItemRadio name="target" value="one">
                    收藏
                  </MenuItemRadio>
                  <MenuItem disabled>不可用</MenuItem>
                </MenuList>
              </MenuSurface>
            </Menu>
            <MenuItem disabled>不可用</MenuItem>
          </MenuList>
        </MenuSurface>
      </Menu>
    </FluentProvider>
  );
}
