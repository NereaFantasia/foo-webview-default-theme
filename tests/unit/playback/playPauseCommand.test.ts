// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from 'vitest';
import { startCommandRegistry, type KeyInput } from '../../../src/nav/commandRegistry.ts';
import { trackFocusOrigin } from '../../../src/nav/keyFocus.ts';
import { registerPlayPauseCommand } from '../../../src/playback/playPauseCommand.ts';

function space(init: Partial<KeyInput> = {}): KeyInput {
  return {
    key: ' ',
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    defaultPrevented: false,
    preventDefault() {},
    ...init,
  };
}

/** 在 body 下建元素并让它拿到焦点；`pointer` 为 true 时按鼠标点出来的算，否则按键盘移来的算 */
function focusOn(html: string, pointer = false): HTMLElement {
  const box = document.body.appendChild(document.createElement('div'));
  onTestFinished(() => box.remove());
  box.innerHTML = html;
  const target = box.querySelector<HTMLElement>('[data-target]');
  if (!target) throw new Error('缺少 data-target');
  if (pointer) target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
  target.focus();
  return target;
}

function setup() {
  onTestFinished(trackFocusOrigin(window));
  let toggles = 0;
  const commands = startCommandRegistry(null);
  const dispose = registerPlayPauseCommand(commands, {
    playOrPause: async () => {
      toggles += 1;
    },
  });
  return { commands, dispose, toggles: () => toggles };
}

describe('registerPlayPauseCommand', () => {
  it('焦点在页面空白处（没有焦点元素）时，空格切换播放', () => {
    const { commands, toggles } = setup();
    expect(commands.dispatchKey(space())).toBe('playback.playPause');
    expect(toggles()).toBe(1);
  });

  it.each([
    ['输入框', '<input data-target>'],
    ['文本域', '<textarea data-target></textarea>'],
    ['可编辑内容', '<div contenteditable="true" tabindex="0" data-target></div>'],
    ['菜单项所在的菜单', '<div role="menu"><button data-target></button></div>'],
    ['对话框', '<div role="dialog"><button data-target></button></div>'],
  ])('焦点在%s里时空格留给它', (_name, html) => {
    const { commands, toggles } = setup();
    focusOn(html, true);
    expect(commands.dispatchKey(space())).toBeNull();
    expect(toggles()).toBe(0);
  });

  it('键盘聚焦的按钮与滑块留着空格，鼠标点过的不留', () => {
    for (const html of ['<button data-target></button>', '<input type="range" data-target>']) {
      const keyboard = setup();
      focusOn(html);
      expect(keyboard.commands.dispatchKey(space())).toBeNull();
      expect(keyboard.toggles()).toBe(0);

      const mouse = setup();
      focusOn(html, true);
      expect(mouse.commands.dispatchKey(space())).toBe('playback.playPause');
      expect(mouse.toggles()).toBe(1);
    }
  });

  it('按住空格的自动重复不认领', () => {
    const { commands, toggles } = setup();
    expect(commands.dispatchKey(space({ repeat: true }))).toBeNull();
    expect(toggles()).toBe(0);
  });

  it('带修饰键的空格与输入法组字中的空格不认领', () => {
    const { commands, toggles } = setup();
    expect(commands.dispatchKey(space({ ctrlKey: true }))).toBeNull();
    expect(commands.dispatchKey(space({ isComposing: true }))).toBeNull();
    expect(toggles()).toBe(0);
  });

  it('更高层登记的空格先于它', () => {
    const { commands, toggles } = setup();
    const placed: string[] = [];
    commands.register({
      id: 'place.space',
      layer: 'place',
      keys: [{ key: ' ' }],
      run: () => placed.push('place'),
    });
    expect(commands.dispatchKey(space())).toBe('place.space');
    expect(placed).toEqual(['place']);
    expect(toggles()).toBe(0);
  });

  it('注销后不再认领', () => {
    const { commands, dispose } = setup();
    dispose();
    expect(commands.dispatchKey(space())).toBeNull();
  });
});
