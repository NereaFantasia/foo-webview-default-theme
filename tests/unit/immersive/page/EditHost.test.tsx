// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditHost, type EditLayerProps } from '../../../../src/immersive/page/EditHost.tsx';
import { BlankLayer } from '../../../../src/immersive/page/EditLayer.tsx';
import type { EditPage } from '../../../../src/immersive/page/EditPanel.tsx';
import {
  editOpenAtom,
  editPageAtom,
  enterEdit,
  finishEdit,
  openEditPage,
} from '../../../../src/immersive/page/editSession.ts';
import { LinkRow, SliderRow } from '../../../../src/immersive/page/SettingsRows.tsx';
import { ControlSlotsContext } from '../../../../src/immersive/scene/sceneContext.ts';
import { presetOptionsPref } from '../../../../src/immersive/scene/scenePrefs.ts';
import { startSceneEnv, type SceneEnv } from '../../../fixtures/sceneEnv.ts';

// 设置编辑的宿主：面板经控制层的挂载点放到最上层，画首层或停留的内页；按住滑块拖动时只留那一行

const HOME = (
  <>
    <p data-content="home" />
    <LinkRow label="Mask" page="mask" />
  </>
);
const PAGES: readonly EditPage[] = [
  {
    id: 'mask',
    label: 'immersive.group.mask',
    content: (
      <div data-content="mask">
        {['blur', 'width'].map((option) => (
          <SliderRow
            key={option}
            label={option}
            value={7}
            min={0}
            max={16}
            step={1}
            option={option}
            onChange={() => {}}
          />
        ))}
      </div>
    ),
  },
];

beforeEach(() => {
  // jsdom 没有 Element.animate 与 matchMedia：动画立刻完成
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({ finished: Promise.resolve(), cancel() {} }),
  });
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.unstubAllGlobals();
});

function mountHost(env: SceneEnv, layer?: (props: EditLayerProps) => ReactNode) {
  const slot = document.createElement('div');
  document.body.append(slot);
  const root = env.mount(
    <ControlSlotsContext value={{ views: null, edit: slot, corner: null }}>
      <EditHost home={HOME} pages={PAGES} layer={layer} />
    </ControlSlotsContext>,
  );
  const panel = () => slot.querySelector<HTMLElement>('[data-edit-panel]');
  const shows = (content: string) => panel()?.querySelector(`[data-content="${content}"]`) != null;
  const click = (selector: string) => act(() => slot.querySelector<HTMLElement>(selector)?.click());
  return { slot, root, panel, shows, click };
}

const pointer = (type: string, x: number) =>
  new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 10 });

describe('EditHost', () => {
  it('不在编辑里时面板不画', async () => {
    const { slot } = mountHost(await startSceneEnv());
    expect(slot.childElementCount).toBe(0);
  });

  it('进入编辑先画首层，点带箭头的一行进内页，返回回到首层', async () => {
    const env = await startSceneEnv();
    const { shows, click } = mountHost(env);
    act(() => enterEdit(env.store));
    expect(shows('home')).toBe(true);
    click('[data-edit-page="mask"]');
    expect(env.store.get(editPageAtom)).toBe('mask');
    expect(shows('mask')).toBe(true);
    click('[data-edit-back]');
    expect(env.store.get(editPageAtom)).toBeNull();
    expect(shows('home')).toBe(true);
  });

  it('停留的内页不在这个场景的表里时画首层', async () => {
    const env = await startSceneEnv();
    const { shows } = mountHost(env);
    act(() => enterEdit(env.store));
    act(() => openEditPage(env.store, 'waveform'));
    expect(shows('home')).toBe(true);
  });

  it('「完成」关上编辑并保留改动；「取消」把进入时的值写回去', async () => {
    const env = await startSceneEnv();
    const { click } = mountHost(env);
    act(() => enterEdit(env.store));
    act(() => {
      presetOptionsPref.set(env.store, { bleed: { blur: 4 } }, null);
    });
    click('[data-edit-done]');
    expect(env.store.get(editOpenAtom)).toBe(false);
    expect(env.store.get(presetOptionsPref.atom)).toEqual({ bleed: { blur: 4 } });

    act(() => enterEdit(env.store));
    act(() => {
      presetOptionsPref.set(env.store, { bleed: { blur: 9 } }, null);
    });
    click('[data-edit-cancel]');
    expect(env.store.get(editOpenAtom)).toBe(false);
    expect(env.store.get(presetOptionsPref.atom)).toEqual({ bleed: { blur: 4 } });
  });

  it('拖线、按住滑块的途中退出编辑：下次进来面板不让位，画面那一层也不藏', async () => {
    const env = await startSceneEnv();
    const { slot, root, panel } = mountHost(env, (props) => (
      <button
        type="button"
        data-drag
        data-quiet={props.quiet || undefined}
        onClick={() => props.onDragging(true)}
      />
    ));
    act(() => enterEdit(env.store));
    act(() => openEditPage(env.store, 'mask'));
    act(() => root.querySelector<HTMLElement>('[data-drag]')?.click());
    act(() => {
      slot.querySelector('input[data-option="blur"]')?.dispatchEvent(pointer('pointerdown', 10));
      document.dispatchEvent(pointer('pointermove', 30));
    });
    expect(panel()?.hasAttribute('data-yielded')).toBe(true);
    expect(root.querySelector('[data-drag]')?.hasAttribute('data-quiet')).toBe(true);

    act(() => finishEdit(env.store));
    act(() => enterEdit(env.store));
    expect(panel()?.hasAttribute('data-yielded')).toBe(false);
    expect(root.querySelector('[data-drag]')?.hasAttribute('data-quiet')).toBe(false);
  });
});

describe('点画面空白处', () => {
  async function onBlankLayer() {
    const env = await startSceneEnv();
    const { slot, root } = mountHost(env, ({ leaving }) => <BlankLayer leaving={leaving} />);
    act(() => enterEdit(env.store));
    /** 在 10 处按下，在 `to` 处松开 */
    const press = (to: number) =>
      act(() => {
        const layer = root.querySelector('[data-edit-layer]')!;
        layer.dispatchEvent(pointer('pointerdown', 10));
        layer.dispatchEvent(pointer('click', to));
      });
    return { slot, press, open: () => env.store.get(editOpenAtom) };
  }

  it('原地点一下等于「完成」；按下后移动过的不算', async () => {
    const { press, open } = await onBlankLayer();
    press(40);
    expect(open()).toBe(true);
    press(11);
    expect(open()).toBe(false);
  });

  it('面板里的下拉开着时，这一下只收起下拉', async () => {
    const { slot, press, open } = await onBlankLayer();
    const dropdown = slot.querySelector('[data-edit-done]')!;
    dropdown.setAttribute('aria-expanded', 'true');
    press(10);
    expect(open()).toBe(true);
    dropdown.removeAttribute('aria-expanded');
    press(10);
    expect(open()).toBe(false);
  });
});

describe('面板里按住滑块', () => {
  async function onMask() {
    const env = await startSceneEnv();
    const host = mountHost(env);
    act(() => enterEdit(env.store));
    act(() => openEditPage(env.store, 'mask'));
    return { ...host, input: host.slot.querySelector('input[data-option="blur"]')! };
  }

  it('拖动时面板让位，只留那一行；松手后恢复', async () => {
    const { slot, panel, input } = await onMask();
    act(() => {
      input.dispatchEvent(pointer('pointerdown', 10));
    });
    expect(panel()?.hasAttribute('data-holding')).toBe(false);
    act(() => {
      document.dispatchEvent(pointer('pointermove', 30));
    });
    expect(panel()?.hasAttribute('data-holding')).toBe(true);
    const held = slot.querySelectorAll('[data-held]');
    expect(held).toHaveLength(1);
    expect(held[0]?.contains(input)).toBe(true);
    act(() => {
      document.dispatchEvent(pointer('pointerup', 30));
    });
    expect(panel()?.hasAttribute('data-holding')).toBe(false);
    expect(slot.querySelectorAll('[data-held]')).toHaveLength(0);
  });

  it('点一下不挪：不让位', async () => {
    const { panel, input } = await onMask();
    act(() => {
      input.dispatchEvent(pointer('pointerdown', 10));
      document.dispatchEvent(pointer('pointermove', 11));
      document.dispatchEvent(pointer('pointerup', 11));
    });
    expect(panel()?.hasAttribute('data-holding')).toBe(false);
  });
});
