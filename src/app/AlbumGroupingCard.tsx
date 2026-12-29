import { Button, MenuButton, MenuItem, MenuList, MenuTrigger } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useEffect, useState } from 'react';
import { albumKeyOf, type Album } from '../host/libraryContract.ts';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { AlbumIcon20 } from '../kit/albumIcons.ts';
import { useService } from '../kit/useService.ts';
import { albumListKey } from '../library/album-list/albumList.ts';
import { albumsAtom } from '../library/albums.ts';
import { libraryTracksAtom } from '../library/libraryTracks.ts';
import { ALBUM_GROUPING_PREF_KEY, libraryMirrorKey } from '../library/mirror/libraryMirror.ts';
import { playcountMissingAtom } from '../library/playStats.ts';
import { Menu } from '../motion/Surfaces.tsx';
import { SettingsExpander } from '../settings/SettingsExpander.tsx';
import { SettingsRow } from '../settings/SettingsRow.tsx';
import { SettingsSaveNotice } from '../settings/SettingsSaveNotice.tsx';
import { SettingsSelect } from '../settings/SettingsSelect.tsx';
import { SettingsSubheading } from '../settings/SettingsSubheading.tsx';
import { MenuSurface } from '../theme/MenuSurface.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import {
  PatternDialog,
  usePatternPreview,
  type PatternPreviewView,
} from '../track/PatternDialog.tsx';

/** 示例列几张专辑 */
const SAMPLE_SIZE = 5;

/** 对话框里「预设」菜单的几项；方括号让缺专辑名的曲目求出空串，不进任何专辑，与内置规则相同 */
const PRESETS: readonly { readonly label: MessageKey; readonly pattern: string }[] = [
  { label: 'libraryMirror.presetAlbum', pattern: '[%album%]' },
  { label: 'libraryMirror.presetAlbumCase', pattern: '[$lower(%album%)]' },
  { label: 'libraryMirror.presetFolder', pattern: '$directory_path(%path%)' },
  { label: 'libraryMirror.presetFolderAlbum', pattern: '$directory_path(%path%)|[%album%]' },
];

type GroupingMode = 'builtin' | 'custom';

/**
 * 「常规 › 媒体库」的专辑归并：按专辑名与专辑艺人（内置规则），或按用户写的归并字符串。改了即生效，媒体库缓存
 * 随即整库重建；缓存不可用或串无法解析时，各页按内置规则归并，卡头写明
 */
function AlbumGroupingCard() {
  const t = useAtomValueRawSync(translateAtom);
  const mirror = useService(libraryMirrorKey);
  const albumList = useService(albumListKey);
  const pattern = useAtomValueRawSync(mirror.grouping);
  const enabled = useAtomValueRawSync(mirror.enabled);
  const available = useAtomValueRawSync(mirror.available);
  const usage = useAtomValueRawSync(mirror.usage);
  const sync = useAtomValueRawSync(mirror.syncState);
  const controls = useViewControlStyles();
  const [editing, setEditing] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);

  // 存着的串宿主能不能编译：空路径数组只编译不求值
  useEffect(() => {
    if (pattern === '') return;
    let alive = true;
    void albumList.patterns.preview(pattern, []).then((result) => {
      if (alive) setInvalid(result.status === 'invalid' ? pattern : null);
    });
    return () => {
      alive = false;
    };
  }, [albumList, pattern]);

  const custom = pattern !== '';
  const unavailable =
    !available ||
    !enabled ||
    usage.status === 'rebuild-failed' ||
    usage.status === 'failed' ||
    sync.phase === 'failed';
  const rebuilding = !unavailable && usage.status === 'ready' && !usage.built;
  const description = !custom
    ? undefined
    : unavailable
      ? t('libraryMirror.groupingUnavailable')
      : invalid === pattern
        ? t('libraryMirror.groupingInvalid')
        : rebuilding
          ? t('libraryMirror.groupingRebuilding')
          : undefined;

  return (
    <>
      <SettingsExpander
        icon={<AlbumIcon20 />}
        title={t('libraryMirror.grouping')}
        description={description}
        error={custom && (unavailable || invalid === pattern)}
        feedback={
          <SettingsSaveNotice persistence={mirror.persistence} keys={[ALBUM_GROUPING_PREF_KEY]} />
        }
        field
        control={(ids) => (
          <SettingsSelect<GroupingMode>
            {...ids}
            options={[
              { value: 'builtin', label: t('libraryMirror.groupingBuiltin') },
              { value: 'custom', label: t('libraryMirror.groupingCustom') },
            ]}
            value={custom ? 'custom' : 'builtin'}
            // 选「按自定义字符串」时先打开对话框，应用之后才改为按它归并
            onChange={(mode) =>
              mode === 'custom' ? setEditing(true) : void mirror.setGrouping('')
            }
          />
        )}
      >
        <SettingsRow
          title={t('libraryMirror.groupingPattern')}
          description={custom ? pattern : t('libraryMirror.groupingUnset')}
          disabled={!custom}
        >
          {() => (
            <Button className={controls.field} disabled={!custom} onClick={() => setEditing(true)}>
              {t('libraryMirror.groupingEdit')}
            </Button>
          )}
        </SettingsRow>
      </SettingsExpander>
      {editing && <GroupingDialog initial={pattern} onClosed={() => setEditing(false)} />}
    </>
  );
}

/** 编辑归并字符串：示例是专辑清单的前几张专辑与这个串对它们首曲求出的值；应用即写进设置，缓存随即重建 */
function GroupingDialog({
  initial,
  onClosed,
}: {
  readonly initial: string;
  readonly onClosed: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const mirror = useService(libraryMirrorKey);
  const albumList = useService(albumListKey);
  const library = useAtomValueRawSync(libraryTracksAtom);
  const playcountMissing = useAtomValueRawSync(playcountMissingAtom);
  const albums = useAtomValueRawSync(albumsAtom).albums;
  const [pattern, setPattern] = useState(initial);
  const [sample] = useState<readonly Album[]>(() => albums.slice(0, SAMPLE_SIZE));

  // 示例要首曲，整库副本在对话框开着时一直登记着
  useEffect(() => albumList.tracks.want(), [albumList]);
  const empty = pattern.trim() === '';
  const run = useCallback(
    (value: string) => albumList.patterns.preview(value, sample),
    [albumList, sample],
  );
  const result = usePatternPreview(
    empty ? null : pattern,
    library.status === 'ready' ? library.generation : null,
    run,
  );
  const preview: PatternPreviewView = empty
    ? null
    : library.status === 'failed'
      ? 'failed'
      : result === null || result === 'loading'
        ? 'loading'
        : result.status === 'ready'
          ? sample.map((album, at) => ({
              key: albumKeyOf(album),
              name: album.name,
              value: result.values[at] || '—',
            }))
          : result.status;

  return (
    <PatternDialog
      kind="grouping"
      title={t('libraryMirror.groupingTitle')}
      fields={[
        {
          label: t('libraryMirror.groupingPattern'),
          placeholder: '[%album%]',
          value: pattern,
          invalid: preview === 'invalid',
          minRows: 1,
          maxRows: 3,
          tools: <PresetMenu onPick={setPattern} />,
          onChange: setPattern,
        },
      ]}
      preview={preview}
      playcountMissing={playcountMissing}
      save={{
        label: t('libraryMirror.groupingApply'),
        enabled: !empty && preview !== 'invalid' && preview !== 'loading',
        failure: t('libraryMirror.groupingSaveFailed'),
        run: () => mirror.setGrouping(pattern),
      }}
      onClosed={onClosed}
    />
  );
}

/** 字符串框标签行里的「预设」：选一项把它的串整段填进框里 */
function PresetMenu({ onPick }: { readonly onPick: (pattern: string) => void }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuButton appearance="subtle" size="small" data-grouping-presets>
          {t('libraryMirror.groupingPresets')}
        </MenuButton>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          {PRESETS.map((preset) => (
            <MenuItem key={preset.pattern} onClick={() => onPick(preset.pattern)}>
              {t(preset.label)}
            </MenuItem>
          ))}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 「常规」里「应用」之后的媒体库一节：小节标题与专辑归并卡 */
export function LibrarySection() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <SettingsSubheading>{t('libraryMirror.librarySection')}</SettingsSubheading>
      <AlbumGroupingCard />
    </>
  );
}
