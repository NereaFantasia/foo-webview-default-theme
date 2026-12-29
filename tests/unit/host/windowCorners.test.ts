import { createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { startWindowCorners } from '../../../src/host/windowCorners.ts';
import { chooseMainFrame, loadMainFrame, MAIN_FRAME_KEY } from '../../../src/theme/mainFrame.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

function setup(hostMode: string, saved?: string) {
  const host = installFakeHost();
  host.answer('window.getCornerPreference', {
    success: true,
    mode: hostMode,
    preference: hostMode,
  });
  const store = createStore();
  const values = new Map(saved ? [[MAIN_FRAME_KEY, saved]] : []);
  loadMainFrame(store, { getItem: (key) => values.get(key) ?? null, setItem() {} });
  const service = startWindowCorners(store, host.fb);
  return { host, store, service };
}

describe('窗口圆角跟随主视图外框', () => {
  it('宿主此刻的圆角与所选一致时启动不设，避免多一次窗口外框重绘', async () => {
    const env = setup('default');
    await vi.waitFor(() => expect(env.host.callsTo('window.getCornerPreference')).toHaveLength(1));
    chooseMainFrame(env.store, 'stroke', false, null);
    await Promise.resolve();
    expect(env.host.callsTo('window.setCornerPreference')).toEqual([]);
  });

  it('存档选了直角时启动就把窗口改成直角，之后换档跟着换', async () => {
    const env = setup('round', JSON.stringify({ radius: 'none' }));
    await vi.waitFor(() =>
      expect(env.host.callsTo('window.setCornerPreference')).toEqual([{ mode: 'none' }]),
    );
    chooseMainFrame(env.store, 'radius', 'small', null);
    chooseMainFrame(env.store, 'radius', 'standard', null);
    await vi.waitFor(() =>
      expect(env.host.callsTo('window.setCornerPreference')).toEqual([
        { mode: 'none' },
        { mode: 'small' },
        { mode: 'round' },
      ]),
    );
  });

  it('读不到宿主的圆角时按所选设一次', async () => {
    const env = setup('round');
    env.host.answer('window.getCornerPreference', hostFailure('INTERNAL_ERROR'));
    const store = createStore();
    startWindowCorners(store, env.host.fb);
    await vi.waitFor(() =>
      expect(env.host.callsTo('window.setCornerPreference')).toContainEqual({ mode: 'round' }),
    );
  });

  it('释放后不再跟随', async () => {
    const env = setup('round');
    await vi.waitFor(() => expect(env.host.callsTo('window.getCornerPreference')).toHaveLength(1));
    await Promise.resolve();
    env.service.dispose();
    chooseMainFrame(env.store, 'radius', 'none', null);
    expect(env.host.callsTo('window.setCornerPreference')).toEqual([]);
  });
});
