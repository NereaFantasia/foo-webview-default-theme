// @vitest-environment jsdom
import { createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import type { ContextMenuCommand } from '../../../../src/kit/context-menu/contextMenuItems.ts';
import {
  openMiniMenu,
  openMiniQueueMenu,
  type MiniMenuDeps,
  type MiniMenuFace,
  type MiniQueueMenuDeps,
} from '../../../../src/shell/miniplayer/miniMenu.ts';

const command = (id: string, look: Partial<ContextMenuCommand> = {}): ContextMenuCommand => ({
  kind: 'command',
  id,
  label: id,
  onSelect: () => {},
  ...look,
});

/** 打开队列行的菜单并选中 `pick`，交回下发给宿主的各项 */
async function open(track: Partial<MiniQueueMenuDeps['track']>, pick: string | null = null) {
  const popup = vi.fn<MiniMenuFace['menu']['popup']>().mockResolvedValue(pick);
  const noop = () => {};
  await openMiniQueueMenu(
    createStore(),
    {
      commands: { play: noop, next: noop, enqueue: noop, moveToTop: null, remove: null },
      run: (run) => run(),
      track: { send: [], favorite: [], album: [], artist: [], station: [], ...track },
    },
    { x: 0, y: 0 },
    { menu: { popup }, ui: { getBounds: () => Promise.reject(new Error('没有窗口')) } },
  );
  return popup.mock.calls[0]?.[0] ?? [];
}

describe('迷你播放器的更多菜单', () => {
  it('当前曲目可以转到专辑，也可以转到艺人', async () => {
    const popup = vi.fn<MiniMenuFace['menu']['popup']>().mockResolvedValue(null);
    const noop = () => {};
    const done = () => Promise.resolve();
    const deps: MiniMenuDeps = {
      playback: { setOrder: done, stop: done },
      nowPlaying: { prepareStop: done, setStopAfter: done, close: noop },
      devices: { refresh: noop, select: done },
      track: {
        send: [],
        favorite: [],
        album: [command('go-to-album')],
        artist: [command('go-to-artist')],
        station: [],
      },
      page: null,
      openPage: noop,
      lyrics: null,
      glow: null,
      openSettings: noop,
    };
    await openMiniMenu(createStore(), deps, { x: 0, y: 0 }, noop, {
      menu: { popup },
      ui: { getBounds: () => Promise.reject(new Error('没有窗口')) },
    });
    const ids = popup.mock.calls[0]?.[0].map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining(['go-to-album', 'go-to-artist']));
  });
});

describe('迷你播放器队列行的菜单', () => {
  it('不适用的组不出，也不留下多余的分隔线', async () => {
    const items = await open({});
    expect(items.map((item) => item.id ?? item.type)).toEqual(['play', 'next', 'enqueue']);
  });

  it('「恢复原队列」作用于整个队列，不出现在一行的菜单里', async () => {
    const items = await open({ station: [command('create-station'), command('radio-return')] });
    const ids = items.map((item) => item.id);
    expect(ids).toContain('create-station');
    expect(ids).not.toContain('radio-return');
  });

  it('置灰的项把原因写在名称后面，子菜单里的也一样', async () => {
    const items = await open({
      send: [
        {
          kind: 'submenu',
          id: 'send-to',
          label: '发送到',
          items: [command('a', { label: '夜跑', disabled: true, detail: '已锁定' })],
        },
      ],
      album: [command('go-to-album', { label: '转到专辑', disabled: true, reason: '没有专辑页' })],
    });
    expect(items.find((item) => item.id === 'send-to')?.submenu).toEqual([
      expect.objectContaining({ label: '夜跑 (已锁定)', enabled: false }),
    ]);
    expect(items.find((item) => item.id === 'go-to-album')).toMatchObject({
      label: '转到专辑 (没有专辑页)',
      enabled: false,
    });
  });

  it('命令右侧展开的子菜单另起一行', async () => {
    const items = await open({
      favorite: [
        command('favorite', {
          branch: {
            kind: 'submenu',
            id: 'favorite-in',
            label: '收藏到',
            items: [command('local')],
          },
        }),
      ],
    });
    const at = items.findIndex((item) => item.id === 'favorite');
    expect(items[at]?.submenu).toBeUndefined();
    expect(items[at + 1]).toMatchObject({
      label: '收藏到',
      submenu: [expect.objectContaining({ id: 'local' })],
    });
  });

  it('选中的项在菜单收起后执行', async () => {
    const onSelect = vi.fn();
    await open({ favorite: [command('favorite', { onSelect })] }, 'favorite');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
