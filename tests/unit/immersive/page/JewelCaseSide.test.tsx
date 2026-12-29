// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { JewelCaseSideKey } from '../../../../src/immersive/page/JewelCaseSide.tsx';
import {
  createSceneActions,
  resetScene,
  sceneStateAtom,
} from '../../../../src/immersive/scene/sceneActions.ts';
import { SceneActionsContext } from '../../../../src/immersive/scene/sceneContext.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

/** 挂上侧栏键，返回按钮与侧栏展开方式的读取函数 */
async function mountKey(side: { fits: boolean; open: boolean }) {
  const env = await startSceneEnv();
  resetScene(env.store, 'queue');
  // 过渡直接执行，不起视图过渡
  const actions = createSceneActions(env.store, (update) => update());
  const root = env.mount(
    <SceneActionsContext value={actions}>
      <JewelCaseSideKey side={side} mirror={false} />
    </SceneActionsContext>,
  );
  const key = root.querySelector<HTMLButtonElement>('[data-side-key]');
  if (!key) throw new Error('侧栏键没有渲染');
  return { key, sidebar: () => env.store.get(sceneStateAtom).sidebar };
}

describe('JewelCaseSideKey', () => {
  it('侧栏收着时点了展开', async () => {
    const { key, sidebar } = await mountKey({ fits: true, open: false });
    expect(key.getAttribute('aria-pressed')).toBe('false');
    act(() => key.click());
    expect(sidebar()).toBe('open');
  });

  it('侧栏开着时是按下态，点了收起', async () => {
    const { key, sidebar } = await mountKey({ fits: true, open: true });
    expect(key.getAttribute('aria-pressed')).toBe('true');
    act(() => key.click());
    expect(sidebar()).toBe('closed');
  });

  it('舞台放不下侧栏时不显示', async () => {
    const { key } = await mountKey({ fits: false, open: false });
    expect(key.closest<HTMLElement>('[data-key-tray]')?.style.display).toBe('none');
  });
});
