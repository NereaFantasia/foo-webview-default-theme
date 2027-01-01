import { describe, expect, it } from 'vitest';
import { ImmersiveControls } from '../../../../src/immersive/page/ImmersiveControls.tsx';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { browserPanelKey } from '../../../../src/nav/browserPanel.ts';
import { stubBrowserPanel } from '../../../fixtures/browserPanelStub.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneLyrics } from '../../../fixtures/sceneLyrics.ts';

const KEY = /<button[^>]*data-settings-key[^>]*>/;
const EXIT = /<button[^>]*aria-keyshortcuts="Escape"[^>]*>/;
const BROWSE = /<button[^>]*data-browse-key[^>]*>/;
/** 让位的键组的开标签：左边一组、场景的键、退出键 */
const AWAY = /<div[^>]*data-away[^>]*inert[^>]*>|<div[^>]*inert[^>]*data-away[^>]*>/g;
/** 设置键所在的圆 */
const SETTINGS_TRAY = /<div[^>]*data-key-shell[^>]*>(?=<button[^>]*data-settings-key)/;

/** 设置键进入编辑时要记下歌词偏好，环境里另装歌词服务 */
async function startControlsEnv() {
  const env = await startSceneEnv();
  await startSceneLyrics(env, null);
  return env;
}

describe('ImmersiveControls', () => {
  it('设置键在退出键左边；退出键的名字不带快捷键', async () => {
    const env = await startControlsEnv();
    const html = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    const settings = html.indexOf('data-settings-key');
    expect(settings).toBeGreaterThanOrEqual(0);
    expect(html.search(EXIT)).toBeGreaterThan(settings);
    expect(html.match(EXIT)?.[0]).toMatch(/aria-label="(Exit|退出沉浸)"/);
  });

  it('设置键有名字，是普通的键：没有菜单，也没有按下态', async () => {
    const env = await startControlsEnv();
    const html = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    const key = html.match(KEY)?.[0] ?? '';
    expect(key).toMatch(/aria-label="(Settings|设置)"/);
    expect(key).not.toContain('aria-haspopup');
    expect(key).not.toContain('aria-pressed');
  });

  it('浏览键排在最前；面板开着是按下态，面板用不了时不出', async () => {
    const env = await startControlsEnv();
    const closed = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    expect(closed.indexOf('data-settings-key')).toBeGreaterThan(closed.indexOf('data-browse-key'));
    expect(closed.match(BROWSE)?.[0]).toMatch(/aria-label="(Browse library|浏览媒体库)"/);
    expect(closed.match(BROWSE)?.[0]).toContain('aria-pressed="false"');

    env.bind(bindService(browserPanelKey, stubBrowserPanel({ open: true }).service));
    const open = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    expect(open.match(BROWSE)?.[0]).toContain('aria-pressed="true"');

    env.bind(bindService(browserPanelKey, stubBrowserPanel({ available: false }).service));
    const narrow = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    expect(narrow).not.toContain('data-browse-key');
  });

  it('编辑时别的键让位，设置键留着给面板展开与缩回，但不接指针与焦点；不在编辑时都在', async () => {
    const env = await startControlsEnv();
    const editing = env.render(
      <ImmersiveControls shell={null} shown editing onFocusWithin={() => {}} />,
    );
    const idle = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    expect(editing.match(AWAY)).toHaveLength(3);
    expect(editing.match(SETTINGS_TRAY)?.[0]).toContain('inert');
    expect(editing.match(SETTINGS_TRAY)?.[0]).not.toContain('data-away');
    expect(idle).not.toContain('data-away');
    expect(idle).not.toContain('inert');
  });

  it('藏起时整层带 data-hidden，显示时没有', async () => {
    const env = await startControlsEnv();
    const hidden = env.render(
      <ImmersiveControls shell={null} shown={false} onFocusWithin={() => {}} />,
    );
    const shown = env.render(<ImmersiveControls shell={null} shown onFocusWithin={() => {}} />);
    expect(hidden).toContain('data-hidden');
    expect(shown).not.toContain('data-hidden');
  });
});
