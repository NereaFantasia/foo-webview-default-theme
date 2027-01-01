// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { RepeatKey, ShuffleKey } from '../../../../src/playback/controls/OrderToggleKeys.tsx';
import type { OrderName } from '../../../../src/playback/playbackOrder.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

const INDEX: Readonly<Record<OrderName, number>> = {
  default: 0,
  'repeat-playlist': 1,
  'repeat-track': 2,
  random: 3,
  'shuffle-tracks': 4,
  'shuffle-albums': 5,
  'shuffle-folders': 6,
};

/** 挂上两个键，并让宿主报出指定的顺序；`sent` 取最近一次发出的顺序 */
async function start() {
  const env = await startSceneEnv();
  const root = env.mount(
    <>
      <ShuffleKey className="" disabled={false} />
      <RepeatKey className="" disabled={false} />
    </>,
  );
  const keyOf = (name: 'shuffle' | 'repeat') => {
    const key = root.querySelector<HTMLButtonElement>(`[data-player-key="${name}"]`);
    if (!key) throw new Error(`没有 ${name} 键`);
    return key;
  };
  return {
    report: async (name: OrderName) => {
      const order = INDEX[name];
      env.host.answer('playback.getPlaybackOrder', {
        success: true,
        order,
        orderName: name,
        name,
        orderIndex: order,
      });
      await act(async () => {
        env.host.emit('playback:orderChanged', { orderIndex: order, order });
        await flush();
      });
    },
    click: async (name: 'shuffle' | 'repeat') => {
      await act(async () => {
        keyOf(name).click();
        await flush();
      });
      return env.host.callsTo('playback.setPlaybackOrder').at(-1)?.['name'];
    },
    names: () => [
      keyOf('shuffle').getAttribute('aria-label'),
      keyOf('repeat').getAttribute('aria-label'),
    ],
    pressed: () => [
      keyOf('shuffle').getAttribute('aria-pressed'),
      keyOf('repeat').getAttribute('aria-pressed'),
    ],
  };
}

describe('乱序键与循环键', () => {
  it('乱序键单击依次换四种乱序方式，最后一种之后回到默认顺序', async () => {
    const keys = await start();
    const steps: readonly (readonly [OrderName, OrderName])[] = [
      ['default', 'shuffle-tracks'],
      ['shuffle-tracks', 'shuffle-albums'],
      ['shuffle-albums', 'shuffle-folders'],
      ['shuffle-folders', 'random'],
      ['random', 'default'],
      ['repeat-track', 'shuffle-tracks'],
    ];
    for (const [now, next] of steps) {
      await keys.report(now);
      expect(await keys.click('shuffle'), `从 ${now} 起`).toBe(next);
    }
  });

  it('循环键单击依次是列表循环、单曲循环、默认；乱序开着时切到列表循环', async () => {
    const keys = await start();
    const steps: readonly (readonly [OrderName, OrderName])[] = [
      ['default', 'repeat-playlist'],
      ['repeat-playlist', 'repeat-track'],
      ['repeat-track', 'default'],
      ['shuffle-albums', 'repeat-playlist'],
    ];
    for (const [now, next] of steps) {
      await keys.report(now);
      expect(await keys.click('repeat'), `从 ${now} 起`).toBe(next);
    }
  });

  it('两个键的名字各写各的状态，没开的一边写关', async () => {
    const keys = await start();
    await keys.report('default');
    expect(keys.names()).toEqual(['Shuffle: off', 'Repeat: off']);
    await keys.report('repeat-playlist');
    expect(keys.names()).toEqual(['Shuffle: off', 'Repeat (playlist)']);
    await keys.report('shuffle-albums');
    expect(keys.names()).toEqual(['Shuffle (albums)', 'Repeat: off']);
  });

  it('两个键至多亮一个，跟着宿主报的顺序；默认顺序时都不亮', async () => {
    const keys = await start();
    await keys.report('default');
    expect(keys.pressed()).toEqual(['false', 'false']);
    await keys.report('random');
    expect(keys.pressed()).toEqual(['true', 'false']);
    await keys.report('repeat-track');
    expect(keys.pressed()).toEqual(['false', 'true']);
  });
});
