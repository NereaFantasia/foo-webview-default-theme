import { MenuSurface } from '../../theme/MenuSurface.tsx';
import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  MenuDivider,
  MenuItem,
  MenuList,
} from '@fluentui/react-components';
import { Dialog, Menu } from '../../motion/Surfaces.tsx';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import {
  Add16Regular,
  Broom16Regular,
  Copy16Regular,
  Delete16Regular,
  Edit16Regular,
  FolderOpen16Regular,
  LinkDismiss16Regular,
  List16Regular,
  Play16Regular,
  Rename16Regular,
  Save16Regular,
  SaveMultiple16Regular,
  SquareMultiple16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { playlistsAtom } from '../../playback/playlists.ts';
import { useRetained } from '../../kit/useRetained.ts';
import { useService } from '../../kit/useService.ts';
import { autoplaylistEditKey } from '../autoplaylistEdit.ts';
import { playlistActionsKey } from '../playlistActions.ts';
import { keyHint } from '../../nav/commandRegistry.ts';
import { RENAME_KEYS } from './usePlaylistKeys.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';

/** 右键落在哪、针对哪一张（GUID）；落在清单空白处时 `guid` 为 null */
export interface PlaylistMenuTarget {
  readonly guid: string | null;
  readonly x: number;
  readonly y: number;
  /** 菜单关掉后焦点回到这里：没有触发键，Fluent 不会自己交还 */
  readonly returnFocus: HTMLElement | null;
}

export interface PlaylistMenuProps {
  readonly target: PlaylistMenuTarget | null;
  onClose(): void;
  /** 要改名的那一张；编辑态由清单那边画 */
  onRename(guid: string): void;
  /** 新建一张，与节里的「新建」是同一件事：清单那边先出一行输入名字，名字定了再建 */
  onCreate(): void;
}

interface Confirming {
  readonly guid: string;
  readonly name: string;
  readonly count: number;
  readonly returnFocus: HTMLElement | null;
}

/**
 * 播放列表节的右键菜单与删除前的确认。菜单针对右键落在的那一张，不切换活动列表：右键一张列表本没打算
 * 去那里。落在清单空白处时换成新建、载入、保存全部三项
 *
 * 改内容的几项按锁置灰；只作用于活动列表的几项在别的列表上置灰，并提示先切过去。「编辑自动播放列表」
 * 与「转为普通播放列表」只在自动播放列表上出现：编辑不按锁置灰（自动播放列表本身就是锁），对话框由装配层挂的
 * 那一份开，不论当前在哪个页面。删除非空列表先确认：宿主没有回收站，删了就没了；空列表直接删
 *
 * 目标按 GUID 记：菜单开着时那张被删了，菜单直接收起；确认框开着时被删了，确认也不会删到别的列表上
 */
export function PlaylistMenu({ target, onClose, onRename, onCreate }: PlaylistMenuProps) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const { items, activeGuid } = useAtomValueRawSync(playlistsAtom);
  const actions = useService(playlistActionsKey);
  const edit = useService(autoplaylistEditKey);
  const [confirming, setConfirming] = useState<Confirming>();
  // 关闭时 `target` 先被清空：位置与菜单内容都按关闭前的那一份画到退场结束，否则菜单会先跳到左上角、
  // 换成空白处的三项，再消失
  const shown = useRetained(target);
  const entry = shown?.guid ? items.find((item) => item.guid === shown.guid) : undefined;
  const gone = target !== null && target.guid !== null && entry === undefined;
  const locked = entry?.isLocked ?? false;
  const inactive = entry !== undefined && entry.guid !== activeGuid;
  const lockedReason = locked ? t('playlist.lockedReason') : undefined;
  const activeReason = inactive ? t('playlist.activeOnly') : undefined;

  /** 先把焦点交还，再跑动作：动作可能弹宿主的对话框，焦点得先落回原处 */
  const run = (action: () => unknown) => () => {
    target?.returnFocus?.focus();
    void action();
  };
  const remove = (guid: string, name: string, count: number) => {
    if (count > 0) setConfirming({ guid, name, count, returnFocus: target?.returnFocus ?? null });
    else void actions.remove(guid);
  };
  // 对话框关掉时焦点回到右键的那一行：菜单先关、对话框后开，Fluent 记下的是菜单那一刻的焦点
  const closeConfirm = (confirmed: boolean) => {
    if (confirmed && confirming) void actions.remove(confirming.guid);
    confirming?.returnFocus?.focus();
    setConfirming(undefined);
  };

  return (
    <>
      <Menu
        open={target !== null && !gone}
        onOpenChange={(_, data) => {
          if (data.open) return;
          onClose();
          if (document.activeElement === document.body) target?.returnFocus?.focus();
        }}
        origin={shown ?? null}
      >
        <MenuSurface onContextMenu={(event) => event.preventDefault()}>
          <MenuList aria-label={t('playlist.menu')}>
            {entry ? (
              <>
                <MenuItem
                  icon={<Play16Regular />}
                  disabled={entry.trackCount === 0}
                  onClick={run(() => actions.play(entry.guid))}
                >
                  {t('playlist.play')}
                </MenuItem>
                <MenuDivider />
                <MenuItem
                  icon={<Rename16Regular />}
                  secondaryContent={keyHint(RENAME_KEYS)}
                  onClick={run(() => onRename(entry.guid))}
                >
                  {t('playlist.rename')}
                </MenuItem>
                <MenuItem
                  icon={<Copy16Regular />}
                  onClick={run(() => actions.duplicate(entry.guid))}
                >
                  {t('playlist.duplicate')}
                </MenuItem>
                {entry.isAutoplaylist && (
                  <>
                    <MenuItem icon={<Edit16Regular />} onClick={run(() => edit.open(entry.guid))}>
                      {t('playlistPage.editAutoplaylist')}
                    </MenuItem>
                    <MenuItem
                      icon={<List16Regular />}
                      onClick={run(() => actions.convertToPlain(entry.guid))}
                    >
                      {t('playlist.convertToPlain')}
                    </MenuItem>
                  </>
                )}
                <ReasonTooltip reason={activeReason}>
                  <MenuItem
                    icon={<Save16Regular />}
                    disabled={inactive}
                    onClick={run(() => actions.savePlaylist(entry.guid))}
                  >
                    {t('playlist.save')}
                  </MenuItem>
                </ReasonTooltip>
                <MenuDivider />
                <ReasonTooltip reason={lockedReason ?? activeReason}>
                  <MenuItem
                    icon={<SquareMultiple16Regular />}
                    disabled={locked || inactive}
                    onClick={run(() => actions.removeDuplicates(entry.guid))}
                  >
                    {t('playlist.removeDuplicates')}
                  </MenuItem>
                </ReasonTooltip>
                <ReasonTooltip reason={lockedReason ?? activeReason}>
                  <MenuItem
                    icon={<LinkDismiss16Regular />}
                    disabled={locked || inactive}
                    onClick={run(() => actions.removeDeadEntries(entry.guid))}
                  >
                    {t('playlist.removeDeadEntries')}
                  </MenuItem>
                </ReasonTooltip>
                <MenuDivider />
                <MenuItem icon={<Add16Regular />} onClick={run(onCreate)}>
                  {t('playlist.create')}
                </MenuItem>
                <MenuDivider />
                <ReasonTooltip reason={lockedReason}>
                  <MenuItem
                    icon={<Broom16Regular />}
                    disabled={locked}
                    onClick={run(() => actions.clear(entry.guid))}
                  >
                    {t('playlist.clear')}
                  </MenuItem>
                </ReasonTooltip>
                <MenuItem
                  icon={<Delete16Regular />}
                  onClick={run(() => remove(entry.guid, entry.name, entry.trackCount))}
                >
                  {t('playlist.remove')}
                </MenuItem>
              </>
            ) : (
              <>
                <MenuItem icon={<Add16Regular />} onClick={run(onCreate)}>
                  {t('playlist.create')}
                </MenuItem>
                <MenuItem icon={<FolderOpen16Regular />} onClick={run(actions.loadPlaylist)}>
                  {t('playlist.load')}
                </MenuItem>
                <MenuItem icon={<SaveMultiple16Regular />} onClick={run(actions.saveAllPlaylists)}>
                  {t('playlist.saveAll')}
                </MenuItem>
              </>
            )}
          </MenuList>
        </MenuSurface>
      </Menu>
      <Dialog
        open={confirming !== undefined}
        modalType="alert"
        onOpenChange={(_, data) => {
          if (!data.open) closeConfirm(false);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('playlist.removeTitle')}</DialogTitle>
            <DialogContent>
              {t(
                plural(
                  confirming?.count ?? 0,
                  'playlist.removeMessageOne',
                  'playlist.removeMessage',
                ),
                {
                  name: confirming?.name ?? '',
                  count: confirming?.count ?? 0,
                },
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => closeConfirm(true)}>
                {t('playlist.removeConfirm')}
              </Button>
              <Button
                className={controls.field}
                data-dialog-focus
                onClick={() => closeConfirm(false)}
              >
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
