// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ContextMenuCommand } from '../../../../src/kit/context-menu/contextMenuItems.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../src/kit/useService.ts';
import { downloadsKey } from '../../../../src/track/download/service.ts';
import { useDownloadMenu } from '../../../../src/track/download/useDownloadMenu.ts';
import { DownloadedMark } from '../../../../src/track/TitleMarks.tsx';
import { musicTrack } from '../../../fixtures/music.ts';
import { startSavedDownloads } from '../../../fixtures/savedDownloads.ts';

const FILE = 'E:\\Music\\下载\\1.flac';
const [SAVED, OTHER] = [musicTrack('1'), musicTrack('2')];

function mount() {
  const store = createStore();
  const { host, service, dispose } = startSavedDownloads(store, SAVED, FILE);
  let menu: ReturnType<typeof useDownloadMenu> | null = null;
  function Probe() {
    menu = useDownloadMenu();
    return [SAVED, OTHER].map(({ ref }) => (
      <p key={ref.id} id={`track-${ref.id}`}>
        <DownloadedMark track={ref} />
      </p>
    ));
  }
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const page = document.body.appendChild(document.createElement('div'));
  const root = createRoot(page);
  act(() =>
    root.render(
      <Provider store={store}>
        <ServicesContext value={serviceMap([bindService(downloadsKey, service)])}>
          <Probe />
        </ServicesContext>
      </Provider>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    page.remove();
    dispose();
  });
  return {
    host,
    service,
    marked: () =>
      [...page.querySelectorAll('[data-downloaded]')].map((mark) => mark.closest('p')?.id),
    entries: (...tracks: readonly (typeof SAVED)[]): ContextMenuCommand[] =>
      menu?.(tracks.map((track) => ({ ref: track.ref, item: track }))) ?? [],
  };
}

it('已下载的一首曲名后有标记，菜单里是「打开所在文件夹」；没下载的没有标记，菜单里是「下载」', async () => {
  const env = mount();
  expect(env.marked()).toEqual(['track-1']);
  const [reveal, ...rest] = env.entries(SAVED);
  expect(rest).toEqual([]);
  expect(reveal?.label).toBe('Show in folder');
  reveal?.onSelect();
  await vi.waitFor(() =>
    expect(env.host.callsTo('shell.showInExplorer')).toMatchObject([{ path: FILE }]),
  );
  expect(env.entries(OTHER).map(({ label }) => label)).toEqual(['Download']);
});

it('多选时只下载其中还没下载的；全都下载过时没有下载项', () => {
  const env = mount();
  const download = vi.spyOn(env.service, 'download').mockResolvedValue();
  const [entry] = env.entries(SAVED, OTHER);
  entry?.onSelect();
  expect(download).toHaveBeenCalledWith([OTHER]);
  expect(env.entries(SAVED, SAVED)).toEqual([]);
});
