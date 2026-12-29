import { atom } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import {
  HISTORY_ROW_HEIGHT,
  HistoryPage,
} from '../../../../src/immersive/history-page/HistoryPage.tsx';
import type { ListenEntry } from '../../../../src/server/listenHistoryProtocol.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

/** 上次运行时播过的一首 */
const EARLIER: ListenEntry = {
  at: Date.UTC(2020, 0, 2, 12),
  track: { kind: 'local', path: 'file://E:/Music/old.flac', subsong: 0 },
  title: '以前的曲目',
  artists: ['Nujabes'],
  album: '',
  duration: 100,
  source: null,
};

describe('HistoryPage', () => {
  it('没有记录时写明，定位键藏着', async () => {
    const env = await startSceneEnv();
    await startSceneQueue(env);
    const html = env.render(<HistoryPage top={66} height={667} />);
    expect(html).toContain('data-scene-element="history"');
    expect(html).toContain(env.store.get(translateAtom)('queue.review.empty'));
    expect(html).toContain('data-queue-locate="hidden"');
  });

  it('列出这次与以前运行时播过的，最近的在最上面，按天分段，行高同队列页', async () => {
    const env = await startSceneEnv();
    const queue = await startSceneQueue(env, {
      listens: { port: atom<number | null>(1), recent: async () => [EARLIER], path: () => null },
    });
    env.play(makeTrack({ path: 'file://E:/Music/a.flac', title: '刚放完的' }));
    await flush();
    env.play(makeTrack({ path: 'file://E:/Music/b.flac', title: '正在播的' }));
    await flush();
    await queue.review.readEarlier();
    const html = env.render(<HistoryPage top={66} height={667} />);
    expect(html).toContain(`--queue-row-height:${HISTORY_ROW_HEIGHT}px`);
    expect(html).toContain('2020');
    expect(html.indexOf('刚放完的')).toBeGreaterThan(0);
    expect(html.indexOf('以前的曲目')).toBeGreaterThan(html.indexOf('刚放完的'));
    expect(html).not.toContain('正在播的');
  });
});
