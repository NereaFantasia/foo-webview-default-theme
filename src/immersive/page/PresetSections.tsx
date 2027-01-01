import { Button } from '@fluentui/react-components';
import {
  ArrowReset20Regular,
  PanelLeftContract20Regular,
  TabDesktop20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { Store } from '../../kit/store.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { SceneLayoutEntry } from '../presets/presets.ts';
import {
  parseStoredOptions,
  withStoredOption,
  type OptionSpec,
  type StoredOptions,
} from '../scene/presetOptions.ts';
import type { PanelGroup, PanelItem } from '../scene/presetPanel.ts';
import {
  collapseWithoutLyricsPref,
  presetOptionsPref,
  startPagePref,
} from '../scene/scenePrefs.ts';
import { SIDEBAR_PAGES, type SidebarPage } from '../scene/sceneState.ts';
import { editPointedAtom, pointEditOption } from './editSession.ts';
import { SelectRow, SettingsSegment, SliderRow, SwitchRow } from './SettingsRows.tsx';

// 预设场景的编辑面板里，每个预设的一组可调项（内页），以及首层共用的侧栏两行。改了立刻写存档，视图里立刻跟着变

/** 存档里这一项此刻的值：合法的存档值，没有就是声明的缺省 */
function optionValue(spec: OptionSpec, stored: StoredOptions, key: string): unknown {
  const kept = parseStoredOptions({ [key]: spec }, stored);
  return Object.hasOwn(kept, key) ? kept[key] : spec.default;
}

/** 把某个预设的存档换成 `next`；空了就整个拿掉，不留一个空对象 */
export function writePresetOptions(
  store: Store,
  entry: SceneLayoutEntry,
  next: StoredOptions,
): void {
  const all = store.get(presetOptionsPref.atom);
  const rest = Object.fromEntries(Object.entries(all).filter(([id]) => id !== entry.id));
  presetOptionsPref.set(store, Object.keys(next).length > 0 ? { ...rest, [entry.id]: next } : rest);
}

/** 从存档里拿掉几项：回到缺省，不是把缺省值写进去，缺省以后改了没改过的用户跟着变 */
export function withoutOptions(stored: StoredOptions, keys: readonly string[]): StoredOptions {
  return Object.fromEntries(Object.entries(stored).filter(([name]) => !keys.includes(name)));
}

/** 内页标题行右端的「恢复默认」；没有改过的项时置灰 */
export function ResetButton({ changed, onReset }: { readonly changed: boolean; onReset(): void }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  return (
    <Button
      appearance="subtle"
      size="small"
      className={controls.icon}
      icon={<ArrowReset20Regular />}
      disabled={!changed}
      data-group-reset
      onClick={onReset}
    >
      {t('immersive.reset')}
    </Button>
  );
}

interface GroupProps {
  readonly entry: SceneLayoutEntry;
  readonly group: PanelGroup;
}

/** 恢复一组可调项，别的组不动 */
export function PresetGroupReset({ entry, group }: GroupProps) {
  const store = useStore();
  const stored = useAtomValueRawSync(presetOptionsPref.atom)[entry.id] ?? {};
  const keys = group.items.map((item) => item.key);
  return (
    <ResetButton
      changed={keys.some((key) => Object.hasOwn(stored, key))}
      onReset={() => writePresetOptions(store, entry, withoutOptions(stored, keys))}
    />
  );
}

/** 一项可调项的控件行：开关是开关，范围是滑块加读数；单选不在这里画。双击滑块回到缺省 */
export function OptionRow({
  entry,
  item,
}: {
  readonly entry: SceneLayoutEntry;
  readonly item: PanelItem;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const stored = useAtomValueRawSync(presetOptionsPref.atom)[entry.id] ?? {};
  const pointed = useAtomValueRawSync(editPointedAtom) === item.key;
  const spec = Object.hasOwn(entry.schema, item.key) ? entry.schema[item.key] : undefined;
  if (!spec) return null;
  const value = optionValue(spec, stored, item.key);
  const write = (next: boolean | number) =>
    writePresetOptions(store, entry, withStoredOption(entry.schema, stored, item.key, next));
  if (spec.kind === 'switch') {
    return <SwitchRow label={t(item.label)} checked={value === true} onChange={write} />;
  }
  if (spec.kind !== 'range' || typeof value !== 'number') return null;
  return (
    <SliderRow
      label={t(item.label)}
      value={value}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      unit={item.unit}
      option={item.key}
      lit={pointed}
      onPoint={(on) => pointEditOption(store, item.key, on)}
      onChange={write}
      onReset={() => writePresetOptions(store, entry, withoutOptions(stored, [item.key]))}
    />
  );
}

/** 按 `apart` 分段 */
function segmentsOf(items: readonly PanelItem[]): PanelItem[][] {
  const segments: PanelItem[][] = [];
  for (const item of items) {
    const last = segments.at(-1);
    if (last && !item.apart) last.push(item);
    else segments.push([item]);
  }
  return segments;
}

/** 预设的一组可调项，一组就是一个内页 */
export function PresetGroupSection({ entry, group }: GroupProps) {
  return segmentsOf(group.items).map((items) => (
    <SettingsSegment key={items[0]?.key} own>
      {items.map((item) => (
        <OptionRow key={item.key} entry={entry} item={item} />
      ))}
    </SettingsSegment>
  ));
}

const START_PAGE_LABELS: Readonly<Record<SidebarPage, MessageKey>> = {
  lyrics: 'rightCard.page.lyrics',
  queue: 'rightCard.page.queue',
  history: 'immersive.page.history',
};

/** 所有预设共用的两行：进视图时先显示哪一页、没有歌词时收不收起侧栏 */
export function SidebarRows() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const collapse = useAtomValueRawSync(collapseWithoutLyricsPref.atom);
  const startPage = useAtomValueRawSync(startPagePref.atom);
  return (
    <>
      <SelectRow
        label={t('settings.immersiveStartPage')}
        icon={TabDesktop20Regular}
        value={startPage}
        options={SIDEBAR_PAGES.map((page) => ({ value: page, label: t(START_PAGE_LABELS[page]) }))}
        marker="start-page"
        onChange={(value) => {
          const page = SIDEBAR_PAGES.find((candidate) => candidate === value);
          if (page) startPagePref.set(store, page);
        }}
      />
      <SwitchRow
        label={t('immersive.collapseWithoutLyrics')}
        icon={PanelLeftContract20Regular}
        checked={collapse}
        marker="collapse-without-lyrics"
        onChange={(checked) => collapseWithoutLyricsPref.set(store, checked)}
      />
    </>
  );
}
