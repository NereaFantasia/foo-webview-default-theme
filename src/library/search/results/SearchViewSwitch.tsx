import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import { SegmentedTabs } from '../../../kit/SegmentedTabs.tsx';
import { FORM_ICONS, ViewPanel, ViewSection } from '../../../kit/ViewPanel.tsx';
import type { SearchView } from './searchView.ts';

const VIEWS: readonly SearchView[] = ['list', 'grid'];

/** 曲目以外各类结果的视图键：面板里只有列表与网格两种版式 */
export function SearchViewSwitch({
  view,
  labelled,
  onChange,
}: {
  readonly view: SearchView;
  /** 宽档键上带「视图」二字 */
  readonly labelled: boolean;
  onChange(view: SearchView): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <ViewPanel labelled={labelled} form={view}>
      <ViewSection label={t('search.view')}>
        <SegmentedTabs
          label={t('search.view')}
          value={view}
          options={VIEWS.map((value) => ({
            value,
            label: t(value === 'list' ? 'search.list' : 'search.grid'),
            icon: FORM_ICONS[value],
          }))}
          onChange={(next) => {
            if (next !== view) onChange(next);
          }}
        />
      </ViewSection>
    </ViewPanel>
  );
}
