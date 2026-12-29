// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { useAtomValue } from 'jotai/react';
import { useSettledItems } from '../../../../src/immersive/coverflow/useSettledItems.ts';
import {
  caseItemsAtom,
  caseItemsPendingAtom,
} from '../../../../src/immersive/jewel-case/caseItems.ts';
import { exclusive } from '../../../../src/playback/libraryView.ts';
import { queueViewAtom, startQueueState } from '../../../../src/playback/queue/queueState.ts';
import { installFakeQueue, queueTracks } from '../../../fixtures/fakeQueue.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

function Probe(props: { items: string; settling: boolean }) {
  return <div data-testid="shown">{useSettledItems(props.items, props.settling)}</div>;
}

describe('useSettledItems', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const shown = () => container.querySelector('[data-testid="shown"]')?.textContent;
  const render = (items: string, settling: boolean) =>
    act(() => root.render(<Probe items={items} settling={settling} />));

  it('读取期间沿用上一份，读好后一次换成新的，不读取时直接跟着变化', () => {
    render('A', false);
    render('B', false);
    expect(shown()).toBe('B');
    // 换曲：正在播放已是新的，两边还在读
    render('B 带旧的两边', true);
    expect(shown()).toBe('B');
    render('B 带半新的两边', true);
    expect(shown()).toBe('B');
    render('C', false);
    expect(shown()).toBe('C');
  });

  it('读取一直不成功时也不能无限期沿用上一份，超时后放行，读取完成后下一次又能沿用上一份', async () => {
    render('A', false);
    render('B', true);
    expect(shown()).toBe('A');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(shown()).toBe('B');
    render('C', false);
    render('D', true);
    expect(shown()).toBe('C');
  });

  // 点一首歌起播时，宿主先把它排进队首并报起播，曲目打开后才换曲，再过一会儿才从队首取走
  it('起播期间临时排在队首的那一首不出现，自己加进队列的照常出现', async () => {
    const host = installFakeHost();
    const [a, b, c] = queueTracks('a', 'b', 'c');
    if (!a || !b || !c) throw new Error('缺曲目');
    const queue = installFakeQueue(host, [a], [b, c]);
    const store = createStore();
    const service = startQueueState(store, host.fb);
    await service.ready;
    const seen: string[] = [];
    function Stage() {
      const items = useSettledItems(
        useAtomValue(caseItemsAtom, { store }),
        false,
        useAtomValue(caseItemsPendingAtom, { store }),
      );
      const text = items.map((item) => item.track?.title ?? '-').join(' ');
      if (seen.at(-1) !== text) seen.push(text);
      return null;
    }
    const step = (run: () => void) =>
      act(async () => {
        run();
        await vi.advanceTimersByTimeAsync(20);
      });
    await step(() => root.render(<Stage />));
    await step(() => {
      queue.set([b, a]);
      host.emit('playback:queueChanged', { origin: 'user_added', count: 2, contentVersion: '2' });
      host.emit('playback:starting', { command: 'play', paused: false });
    });
    await step(() => queue.advance());
    expect(seen).toEqual(['- a']);
    // 命令分成插入与起播两步，中间隔着往返。各步分别渲染，中间状态才看得见
    await step(() => {
      void service.launch(async () => {
        await host.fb.queue.insertNext([c.handle], 0);
        await new Promise((resolve) => setTimeout(resolve, 50));
        await host.fb.queue.playNow(0);
      });
    });
    expect(store.get(queueViewAtom).entries).toHaveLength(2);
    for (let at = 0; at < 4; at++) await step(() => {});
    expect(store.get(queueViewAtom).entries).toHaveLength(1);
    await step(() => void host.fb.queue.insertNext([c.handle], 0));
    expect(seen).toEqual(['- a', '- c a']);
    service.dispose();
  });

  it('主题分几步改动播放序列时只换上最后的结果', async () => {
    const store = createStore();
    expect(store.get(caseItemsPendingAtom)).toBe(false);
    await exclusive(store, async () => expect(store.get(caseItemsPendingAtom)).toBe(true));
    expect(store.get(caseItemsPendingAtom)).toBe(false);
  });

  it('曲目几秒打不开时仍沿用上一份，超过十秒才放行', async () => {
    const starting = (items: string) => act(() => root.render(<Slow items={items} />));
    function Slow({ items }: { items: string }) {
      return <div data-testid="shown">{useSettledItems(items, false, items !== 'A')}</div>;
    }
    starting('A');
    starting('B');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    expect(shown()).toBe('A');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(shown()).toBe('B');
  });
});
