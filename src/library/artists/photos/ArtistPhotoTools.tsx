import { Menu } from '../../../motion/Surfaces.tsx';
import { MenuSurface } from '../../../theme/MenuSurface.tsx';
import { Button, MenuItem, MenuList, MenuTrigger } from '@fluentui/react-components';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import {
  ArrowCounterclockwise16Regular,
  MoreHorizontal20Regular,
  PersonCircle20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import { usePhotoKeyStyles } from '../../biography/photoKeyStyles.ts';
import { useArtists } from '../artistsContext.ts';

export function ArtistPhotoTools({
  artist,
  photo,
}: {
  readonly artist: string;
  readonly photo: string;
}) {
  const { prefs } = useArtists();
  const state = useAtomValueRawSync(prefs.state);
  const t = useAtomValueRawSync(translateAtom);
  const keys = usePhotoKeyStyles();
  return (
    <>
      <Button
        appearance="subtle"
        shape="circular"
        className={keys.key}
        icon={<PersonCircle20Regular />}
        disabled={state.portraits[artist] === photo}
        onClick={() => prefs.update({ portraits: { ...state.portraits, [artist]: photo } })}
      >
        {t('artists.setPortrait')}
      </Button>
      <Menu origin="trigger">
        <MenuTrigger disableButtonEnhancement>
          <Tooltip content={t('common.more')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={keys.key}
              icon={<MoreHorizontal20Regular />}
            />
          </Tooltip>
        </MenuTrigger>
        <MenuSurface>
          <MenuList>
            <MenuItem
              icon={<ArrowCounterclockwise16Regular />}
              disabled={!state.portraits[artist]}
              onClick={() => {
                const portraits = { ...state.portraits };
                delete portraits[artist];
                prefs.update({ portraits });
              }}
            >
              {t('artists.resetPortrait')}
            </MenuItem>
          </MenuList>
        </MenuSurface>
      </Menu>
    </>
  );
}
