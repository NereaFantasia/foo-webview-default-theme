import { Play16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ContextMenu } from '../../kit/context-menu/ContextMenu.tsx';
import { useService } from '../../kit/useService.ts';
import { onlineRadioKey } from '../../playback/onlineRadio.ts';
import type { MusicStation } from '../../server/musicPersonal.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { ObjectTileActions } from '../cover-tile/ObjectTile.tsx';
import { useHomeServices } from './homeContext.ts';

/** 播放平台编好的电台；取不到时由电台服务挂提示 */
export function useStationPlay() {
  const radio = useService(onlineRadioKey);
  const { notify } = useHomeServices();
  return useCallback(
    (station: MusicStation) => {
      notify(null);
      return radio.playStation(station);
    },
    [radio, notify],
  );
}

/** 电台图块的动作与右键菜单。电台没有可打开的页面，单击、播放键与菜单都是播放 */
export function useStationTiles() {
  const t = useAtomValueRawSync(translateAtom);
  const play = useStationPlay();
  const [opened, setOpened] = useState<{
    readonly at: TablePoint;
    readonly station: MusicStation;
  } | null>(null);
  const stationActions = (station: MusicStation): ObjectTileActions => ({
    onOpen: () => void play(station),
    onPlay: () => play(station),
    onMenu: (at) => setOpened({ at, station }),
  });
  const stationMenu = (
    <ContextMenu
      modal
      at={opened?.at ?? null}
      title={opened?.station.title ?? ''}
      targetKey={opened?.station.ref.id ?? ''}
      backLabel={t('context.back')}
      onClose={() => setOpened(null)}
      isCurrent={() => true}
      items={
        opened
          ? [
              {
                kind: 'command',
                id: 'play',
                label: t('album.play'),
                icon: <Play16Regular />,
                onSelect: () => play(opened.station),
              },
            ]
          : []
      }
    />
  );
  return { stationActions, stationMenu };
}
