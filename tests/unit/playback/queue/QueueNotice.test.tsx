// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { pluralAtom } from '../../../../src/i18n/plural.ts';
import { QueueNotice } from '../../../../src/playback/queue/QueueNotice.tsx';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

describe('QueueNotice', () => {
  it('从「接下来」移除后写清几首；点「撤销」先收起提示再撤销', () => {
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    const store = createStore();
    const t = store.get(translateAtom);
    const plural = store.get(pluralAtom);
    const calls: string[] = [];
    const onUndo = vi.fn(() => calls.push('undo'));
    const onDismiss = vi.fn(() => calls.push('dismiss'));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        createElement(
          Provider,
          { store },
          createElement(QueueNotice, { notice: { count: 2 }, failed: 0, onUndo, onDismiss }),
        ),
      );
    });
    unmounts.push(() => {
      act(() => root.unmount());
      container.remove();
    });

    expect(container.textContent).toContain(
      t(plural(2, 'queue.removedOne', 'queue.removed'), { count: 2 }),
    );
    const undo = [...container.querySelectorAll<HTMLElement>('button, a')].find(
      (node) => node.textContent === t('queue.undo'),
    );
    expect(undo).toBeDefined();
    act(() => undo?.click());
    expect(calls).toEqual(['dismiss', 'undo']);
  });
});
