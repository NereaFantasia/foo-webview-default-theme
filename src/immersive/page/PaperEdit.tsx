import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { EDIT_WAVEFORM } from './editSession.ts';
import { EditHost } from './EditHost.tsx';
import { BlankLayer } from './EditLayer.tsx';
import type { EditPage } from './EditPanel.tsx';
import { SettingsSegment } from './SettingsRows.tsx';
import {
  FullscreenRow,
  LayoutChoices,
  PaperRows,
  PerformanceRows,
  WaveformSection,
} from './SettingsSections.tsx';

const PAPER_PAGES: readonly EditPage[] = [
  { id: EDIT_WAVEFORM, label: 'immersive.edit.waveform', content: <WaveformSection /> },
];

function PaperHome() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <LayoutChoices />
      <SettingsSegment own>
        <PaperRows />
      </SettingsSegment>
      <SettingsSegment title={t('immersive.group.general')}>
        <FullscreenRow />
      </SettingsSegment>
      <SettingsSegment>
        <PerformanceRows />
      </SettingsSegment>
    </>
  );
}

/** 图纸视图的设置编辑；图纸没有场景上下文，所以直接放在视图里。画面上没有可描的元素，也没有能拖的线 */
export function PaperEdit() {
  return (
    <EditHost
      home={<PaperHome />}
      pages={PAPER_PAGES}
      layer={({ leaving }) => <BlankLayer leaving={leaving} />}
    />
  );
}
