// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../src/kit/useService.ts';
import {
  onlinePlayKey,
  type OnlinePlay,
} from '../../../../src/library/search/online/onlinePlay.ts';
import { idleElsewhere } from '../../../fixtures/elsewhere.ts';
import { OnlineTopTracks } from '../../../../src/library/online/OnlineTopTracks.tsx';
import { objectOpenerKey, type ObjectOpener } from '../../../../src/nav/objectOpener.ts';
import { playbackKey, type PlaybackService } from '../../../../src/playback/playbackContract.ts';
import { musicStatusKey } from '../../../../src/playback/musicStatus.ts';
import type { MusicPlatform, MusicTrack } from '../../../../src/server/musicObjects.ts';
import type { MusicStatusSource } from '../../../../src/server/musicProtocol.ts';
import { musicStatusRead, musicStatusSources, musicTrack } from '../../../fixtures/music.ts';
import { stubObjectOpener } from '../../../fixtures/objectOpenerStub.ts';
import { startSavedDownloads } from '../../../fixtures/savedDownloads.ts';

const OPENER = bindService(objectOpenerKey, stubObjectOpener());
// 这几条不点封面上的播放键，播放服务只要装得上
const PLAYBACK = bindService(playbackKey, {} as PlaybackService);

/** 只记起播，不入队 */
const playerOf = (play: OnlinePlay['play']): OnlinePlay => ({
  play,
  playAround: play,
  playAfter: async () => false,
  queue: async () => false,
  paths: () => null,
  path: () => null,
});
const PLAYER = bindService(
  onlinePlayKey,
  playerOf(async () => false),
);

/** 行里的音质徽章按平台画，要读后端状态 */
function statusOf(sources: readonly MusicStatusSource[]) {
  return bindService(musicStatusKey, {
    state: atom(musicStatusRead(sources)),
    refresh: vi.fn(),
    apply: vi.fn(),
    reconnect: () => Promise.resolve(),
    dispose: vi.fn(),
  });
}

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('在线艺人页热门歌曲的「播放 MV」键', () => {
  it('只有带 MV 的曲目在曲名后出键；单击、双击它都只播 MV，不起播这一行', () => {
    const store = createStore();
    // 没有专辑：行里不出专辑链接，不用装对象跳转服务
    const plain = musicTrack('1', { album: null });
    const withMv = musicTrack('2', { album: null, mv: { platform: 'wy', id: '5436712' } });
    const onPlay = vi.fn<(index: number) => void>();
    const onPlayMv = vi.fn<(track: MusicTrack) => void>();
    act(() =>
      root.render(
        <Provider store={store}>
          <ServicesContext
            value={serviceMap([
              OPENER,
              PLAYBACK,
              PLAYER,
              idleElsewhere(),
              statusOf(musicStatusSources(['wy'])),
            ])}
          >
            <OnlineTopTracks
              tracks={[plain, withMv]}
              playing={null}
              paused={false}
              unblock={null}
              onPlay={onPlay}
              onMenu={() => {}}
              onDragStart={() => {}}
              onPlayMv={onPlayMv}
            />
          </ServicesContext>
        </Provider>,
      ),
    );
    const keys = host.querySelectorAll<HTMLElement>('[data-online-mv]');
    expect(keys).toHaveLength(1);
    const key = keys[0]!;
    expect(key.closest('[data-online-top-track]')?.getAttribute('data-online-top-track')).toBe('2');
    expect(key.getAttribute('aria-label')).toBe(store.get(translateAtom)('online.playMv'));
    act(() => {
      key.click();
      key.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(onPlayMv).toHaveBeenCalledWith(withMv);
    expect(onPlay).not.toHaveBeenCalled();
  });
});

const qq = { platform: 'tx', id: '1' } as const;
const t = createStore().get(translateAtom);

describe('在线艺人页热门歌曲曲名后的徽章', () => {
  /** 各平台的账号会员状态都是 `vip` 时画出来的这一首 */
  function bodyOf(patch: Partial<MusicTrack>, vip: boolean | null): HTMLElement {
    const platform: MusicPlatform = patch.ref?.platform ?? 'wy';
    const sources = musicStatusSources([platform]).map((source) => ({
      ...source,
      account: { nickname: null, vip },
    }));
    const html = renderToStaticMarkup(
      <Provider store={createStore()}>
        <ServicesContext
          value={serviceMap([OPENER, PLAYBACK, PLAYER, idleElsewhere(), statusOf(sources)])}
        >
          <OnlineTopTracks
            tracks={[musicTrack('1', { album: null, ...patch })]}
            playing={null}
            paused={false}
            unblock={false}
            onPlay={() => {}}
            onMenu={() => {}}
            onDragStart={() => {}}
            onPlayMv={() => {}}
          />
        </ServicesContext>
      </Provider>,
    );
    return new DOMParser().parseFromString(html, 'text/html').body;
  }
  const textOf = (patch: Partial<MusicTrack>, vip: boolean | null) =>
    bodyOf(patch, vip).textContent;
  const VIP = t('online.vip');
  const PAID = t('online.purchase');

  it('平台标为儿童不宜的曲目在曲名后标 E，没标的不标', () => {
    const labelOf = (patch: Partial<MusicTrack>) =>
      bodyOf(patch, null).querySelector('[data-explicit]')?.getAttribute('aria-label');
    expect(labelOf({ explicit: true })).toBe(t('online.explicit'));
    expect(labelOf({})).toBeUndefined();
  });

  it('网易云按曲目判：给出能取的档位就不标，没给就标', () => {
    expect(textOf({ access: 'vip' }, null)).toContain(VIP);
    expect(textOf({ access: 'vip', playable: 'flac' }, null)).not.toContain(VIP);
    expect(textOf({ access: 'purchase' }, null)).toContain(PAID);
    expect(textOf({ access: 'purchase', playable: '320k' }, null)).not.toContain(PAID);
  });

  it('只报会员状态的平台按账号判：会员不标 VIP，单独付费的仍标', () => {
    expect(textOf({ ref: qq, access: 'vip' }, false)).toContain(VIP);
    expect(textOf({ ref: qq, access: 'vip' }, true)).not.toContain(VIP);
    expect(textOf({ ref: qq, access: 'purchase' }, true)).toContain(PAID);
  });
});

describe('平台放不了、已经下载的曲目', () => {
  /** 第一首已下载，第二首没有，其余相同；答各行的状态与起播的序号 */
  function mount(patch: Partial<MusicTrack>, unblock: boolean) {
    const store = createStore();
    const platform = patch.ref?.platform ?? 'wy';
    const tracks = ['1', '2'].map((id) =>
      musicTrack(id, { album: null, ...patch, ref: { platform, id } }),
    );
    const downloads = startSavedDownloads(store, tracks[0]!, 'E:\\Music\\下载\\1.flac');
    onTestFinished(downloads.dispose);
    const played: number[] = [];
    act(() =>
      root.render(
        <Provider store={store}>
          <ServicesContext
            value={serviceMap([
              OPENER,
              PLAYBACK,
              PLAYER,
              idleElsewhere(),
              statusOf(musicStatusSources(['wy'])),
            ])}
          >
            <OnlineTopTracks
              tracks={tracks}
              playing={null}
              paused={false}
              unblock={unblock}
              onPlay={(index) => played.push(index)}
              onMenu={() => {}}
              onDragStart={() => {}}
              onPlayMv={() => {}}
            />
          </ServicesContext>
        </Provider>,
      ),
    );
    const rows = [...host.querySelectorAll<HTMLElement>('[data-online-top-track]')];
    return { rows, played };
  }

  it('无版权的照常显示、双击起播；没下载的仍变淡、不起播', () => {
    const { rows, played } = mount({ access: 'unavailable' }, false);
    expect(rows.map((row) => row.querySelector('[data-downloaded]') !== null)).toEqual([
      true,
      false,
    ]);
    expect(rows.map((row) => row.hasAttribute('data-dimmed'))).toEqual([false, true]);
    act(() => {
      for (const row of rows) row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(played).toEqual([0]);
  });

  it('放的是本地文件，不标第三方补全与会员字样；没下载的照标', () => {
    const { rows } = mount({ access: 'unavailable' }, true);
    expect(rows.map((row) => row.querySelector('[data-online-unblocked]') !== null)).toEqual([
      false,
      true,
    ]);
    const vip = mount({ access: 'vip' }, false).rows;
    const word = createStore().get(translateAtom)('online.vip');
    expect(vip.map((row) => row.textContent?.includes(word))).toEqual([false, true]);
  });

  it('第三方补全只管网易云：开着时，别的平台无版权的仍变淡，不标补全，提示写它自己的名字', () => {
    const { rows, played } = mount({ ref: qq, access: 'unavailable' }, true);
    const row = rows[1]!;
    expect(row.hasAttribute('data-dimmed')).toBe(true);
    expect(row.querySelector('[data-online-unblocked]')).toBeNull();
    expect(row.title).toBe(t('online.blockedOn', { platform: t('online.platform.tx') }));
    act(() => void row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(played).toEqual([]);
  });
});

describe('从别的平台补进来的热门歌曲', () => {
  it('在那边排第几名就插到第几位，标出平台；单击打开它的专辑并定位，播放键只放它，不占露出的名额', () => {
    const store = createStore();
    const opener = { ...stubObjectOpener(), open: vi.fn<ObjectOpener['open']>(async () => 'done') };
    const play = vi.fn<OnlinePlay['play']>(async () => true);
    const onPlay = vi.fn<(index: number) => void>();
    const tracks = Array.from({ length: 12 }, (_, id) => musicTrack(`w${id}`, { album: null }));
    const theirs = (id: string) => ({
      ...musicTrack(id, {
        title: id,
        album: { ref: { platform: 'tx', id: 'al' }, title: '范特西' },
      }),
      ref: { platform: 'tx' as const, id },
    });
    act(() =>
      root.render(
        <Provider store={store}>
          <ServicesContext
            value={serviceMap([
              bindService(objectOpenerKey, opener),
              PLAYBACK,
              bindService(onlinePlayKey, playerOf(play)),
              idleElsewhere(),
              statusOf(musicStatusSources(['wy', 'tx'])),
            ])}
          >
            <OnlineTopTracks
              tracks={tracks}
              added={[
                { track: theirs('q3'), rank: 3 },
                { track: theirs('q0'), rank: 0 },
              ]}
              playing={null}
              paused={false}
              unblock={null}
              onPlay={onPlay}
              onMenu={() => {}}
              onDragStart={() => {}}
              onPlayMv={() => {}}
            />
          </ServicesContext>
        </Provider>,
      ),
    );
    const rows = [...host.querySelectorAll<HTMLElement>('[data-online-top-track]')];
    expect(rows.slice(0, 5).map((row) => row.dataset.onlineTopTrack)).toEqual([
      'q0',
      'w0',
      'w1',
      'q3',
      'w2',
    ]);
    expect(rows[3]!.querySelector('[data-elsewhere]')?.getAttribute('data-elsewhere')).toBe('tx');
    // 自己的 12 首都露得出，补进来的不占名额，所以没有「显示全部」
    expect(host.querySelector('[aria-expanded]')).toBeNull();
    expect(host.querySelectorAll('[data-added]')).toHaveLength(2);

    act(() => void rows[3]!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(opener.open).toHaveBeenCalledWith({
      kind: 'onlineList',
      list: { kind: 'album', ref: { platform: 'tx', id: 'al' }, title: '范特西', focus: 'q3' },
    });

    act(() => rows[3]!.querySelector<HTMLElement>('[data-press="parent"]')!.click());
    expect(play.mock.calls[0]?.[0].map((track) => track.ref.id)).toEqual(['q3']);
    expect(opener.open).toHaveBeenCalledTimes(1);

    act(() => void rows[4]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(onPlay).toHaveBeenCalledWith(2);
  });
});
