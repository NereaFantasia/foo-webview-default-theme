import { describe, expect, it } from 'vitest';
import {
  QUEUE_PAGE_ROW_HEIGHT,
  QueuePage,
} from '../../../../src/immersive/queue-page/QueuePage.tsx';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';

describe('QueuePage', () => {
  it('根节点带元素标记，行高 56 写进列表，不画当前曲目卡与播放历史', async () => {
    const env = await startSceneEnv();
    await startSceneQueue(env);
    const html = env.render(<QueuePage top={66} height={667} />);
    expect(html).toContain('data-scene-element="queue"');
    expect(html).toContain(`--queue-row-height:${QUEUE_PAGE_ROW_HEIGHT}px`);
    expect(html).not.toContain('data-queue-history-key');
    // 没有队列也没有接下来：只写「播放队列为空」，没有当前曲目卡
    expect(html).toMatch(/播放队列为空|Queue is empty/i);
  });

  it('列的上沿与高度由预设给，写成变量', async () => {
    const env = await startSceneEnv();
    await startSceneQueue(env);
    const html = env.render(<QueuePage top={66} height={667} />);
    expect(html).toContain('--column-top:66px');
    expect(html).toContain('--column-height:667px');
    expect(QUEUE_PAGE_ROW_HEIGHT).toBe(56);
  });

  it('列底没有工具条，只有定位键：停在置顶处时藏着，也不进无障碍树', async () => {
    const env = await startSceneEnv();
    await startSceneQueue(env);
    const html = env.render(<QueuePage top={66} height={667} />);
    expect(html).not.toContain('role="toolbar"');
    expect(html).toMatch(/data-queue-locate="hidden"[^>]*aria-hidden="true"/);
  });
});
