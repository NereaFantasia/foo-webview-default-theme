// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PrimaryPlayButton } from '../../../src/theme/PrimaryPlayButton.tsx';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

async function mount(onClick: () => unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PrimaryPlayButton aria-label="播放" onClick={onClick} />));
  const button = host.querySelector('button');
  if (!button) throw new Error('没有按钮');
  return {
    button,
    press: () => act(async () => button.click()),
    wait: (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms)),
  };
}

it('起播要等一会时转圈并不再响应单击，完成后恢复；很快完成的不转圈', async () => {
  let finish: () => void = () => {};
  const onClick = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const { button, press, wait } = await mount(onClick);
  await press();
  await wait(300);
  expect(button.getAttribute('aria-busy')).toBeNull();
  await wait(200);
  expect(button.getAttribute('aria-busy')).toBe('true');
  await press();
  expect(onClick).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(button.getAttribute('aria-busy')).toBeNull();

  await press();
  await act(async () => finish());
  await wait(1000);
  expect(button.getAttribute('aria-busy')).toBeNull();
});
