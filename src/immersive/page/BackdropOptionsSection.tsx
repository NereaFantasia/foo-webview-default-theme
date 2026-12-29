import { useAtomValueRawSync, useStore } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import type { BackdropRendererId } from '../backdrop/backdropChoice.ts';
import { PALETTE_CHOICES, type StoredBackdropOptions } from '../backdrop/backdropOptions.ts';
import {
  PALETTE_LABELS,
  backdropRowsOf,
  rowPart,
  rowText,
  writeBackdropRow,
  type BackdropRow,
} from '../backdrop/backdropRows.ts';
import {
  backdropChoiceAtom,
  backdropOptionsAtom,
  resetBackdropOptions,
  restoreBackdropOptions,
} from '../backdrop/backdropState.ts';
import { ResetButton, withoutOptions } from './PresetSections.tsx';
import { SelectRow, SettingsSegment, SliderRow, SwitchRow } from './SettingsRows.tsx';

// 编辑面板「背景」内页里所选渲染器的可调项。行与次序取行表（`backdropRows.ts`），与设置页的「背景选项」卡是同一份

/** 存档里拿掉这一行的值，回到缺省 */
function withoutRow(stored: StoredBackdropOptions, row: BackdropRow): StoredBackdropOptions {
  if (row.target === 'shared') {
    const { titanium, isolation, mesh, flow, glitter } = stored;
    return { titanium, isolation, mesh, flow, glitter };
  }
  return { ...stored, [row.target]: withoutOptions(stored[row.target], [row.key]) };
}

/** 行表里的一行画成面板的控件；双击滑块回到缺省 */
function OptionRow({ row }: { readonly row: BackdropRow }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const write = (value: unknown) => writeBackdropRow(store, row, value);
  if (row.kind === 'range') {
    return (
      <SliderRow
        label={t(row.label)}
        value={row.value}
        min={row.min}
        max={row.max}
        step={row.step}
        text={rowText(row, t)}
        option={row.key}
        onChange={write}
        onReset={() =>
          restoreBackdropOptions(store, withoutRow(store.get(backdropOptionsAtom), row))
        }
      />
    );
  }
  if (row.kind === 'switch') {
    return <SwitchRow label={t(row.label)} checked={row.value} onChange={write} />;
  }
  return (
    <SelectRow
      label={t(row.label)}
      value={row.value}
      options={PALETTE_CHOICES.map((choice) => ({
        value: choice,
        label: t(PALETTE_LABELS[choice]),
      }))}
      onChange={write}
    />
  );
}

/**
 * 所选渲染器的可调项，分「运动」「外观」两节，随音乐律动与它带出的几行单独成段
 *
 * 按所选显示，不按因不支持而回退后的实际渲染器；选纯色时整组不画
 */
export function BackdropOptionsSection() {
  const t = useAtomValueRawSync(translateAtom);
  const choice = useAtomValueRawSync(backdropChoiceAtom);
  const stored = useAtomValueRawSync(backdropOptionsAtom);
  if (choice === 'off') return null;
  const rows = backdropRowsOf(choice, stored);
  const segment = (part: ReturnType<typeof rowPart>, title?: string) => {
    const own = rows.filter((row) => rowPart(row) === part);
    return (
      own.length > 0 && (
        <SettingsSegment title={title}>
          {own.map((row) => (
            <OptionRow key={`${row.target}.${row.key}`} row={row} />
          ))}
        </SettingsSegment>
      )
    );
  };
  return (
    <>
      {segment('flow', t('immersive.edit.motion'))}
      {segment('audio')}
      {segment('look', t('immersive.edit.look'))}
    </>
  );
}

function changed(stored: StoredBackdropOptions, choice: BackdropRendererId): boolean {
  return stored.flowSpeed !== undefined || Object.keys(stored[choice]).length > 0;
}

/** 恢复所选渲染器的全部项，含共用的流动速度；选纯色时不画 */
export function BackdropOptionsReset() {
  const store = useStore();
  const choice = useAtomValueRawSync(backdropChoiceAtom);
  const stored = useAtomValueRawSync(backdropOptionsAtom);
  if (choice === 'off') return null;
  return (
    <ResetButton
      changed={changed(stored, choice)}
      onReset={() => resetBackdropOptions(store, choice)}
    />
  );
}
