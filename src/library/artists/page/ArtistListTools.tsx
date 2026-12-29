import {
  MenuButton,
  MenuDivider,
  MenuGroup,
  MenuGroupHeader,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  ToggleButton,
  makeStyles,
  mergeClasses,
} from '@fluentui/react-components';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import { ArrowSortDownLines20Regular, Broom20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import { MenuSurface } from '../../../theme/MenuSurface.tsx';
import { Menu } from '../../../motion/Surfaces.tsx';
import { FindBox } from '../../../kit/FindBox.tsx';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { useArtists } from '../artistsContext.ts';
import styles from './ArtistListTools.module.css';

const useStyles = makeStyles({ input: { width: '240px', maxWidth: '100%' } });

export interface ArtistListToolsProps {
  readonly text: string;
  readonly tidy: boolean;
  onText(value: string): void;
  onTidy(value: boolean): void;
}

export function ArtistListTools({ text, tidy, onText, onTidy }: ArtistListToolsProps) {
  const services = useArtists();
  const t = useAtomValueRawSync(translateAtom);
  const prefs = useAtomValueRawSync(services.prefs.state);
  const catalog = useAtomValueRawSync(services.catalog.state);
  const controls = useViewControlStyles();
  const classes = useStyles();
  return (
    <div className={styles.root}>
      <div className={styles.filter}>
        <FindBox
          className={classes.input}
          value={text}
          label={t('artists.filter')}
          onText={onText}
        />
        <Menu
          checkedValues={{
            basis: [prefs.basis],
            sort: [prefs.sort],
            direction: [prefs.descending ? 'descending' : 'ascending'],
          }}
        >
          <MenuTrigger disableButtonEnhancement>
            <Tooltip
              content={t('query.sortValue', { value: t(`artists.${prefs.sort}`) })}
              relationship="description"
            >
              <MenuButton
                appearance="subtle"
                className={controls.icon}
                aria-label={t('artists.sort')}
                icon={<ArrowSortDownLines20Regular />}
              >
                {t(`artists.${prefs.sort}`)}
              </MenuButton>
            </Tooltip>
          </MenuTrigger>
          <MenuSurface>
            <MenuList>
              {(['name', 'albums', 'tracks'] as const).map((sort) => (
                <MenuItemRadio
                  key={sort}
                  name="sort"
                  value={sort}
                  onClick={() =>
                    services.prefs.update(
                      sort === prefs.sort ? { sort } : { sort, descending: sort !== 'name' },
                    )
                  }
                >
                  {t(`artists.${sort}`)}
                </MenuItemRadio>
              ))}
              <MenuDivider />
              {(['ascending', 'descending'] as const).map((direction) => (
                <MenuItemRadio
                  key={direction}
                  name="direction"
                  value={direction}
                  onClick={() => services.prefs.update({ descending: direction === 'descending' })}
                >
                  {t(`query.${direction}`)}
                </MenuItemRadio>
              ))}
              <MenuDivider />
              <MenuGroup>
                <MenuGroupHeader>{t('artists.basis')}</MenuGroupHeader>
                {(['albumArtist', 'credited'] as const).map((basis) => (
                  <MenuItemRadio
                    key={basis}
                    name="basis"
                    value={basis}
                    onClick={() => services.prefs.update({ basis })}
                  >
                    {t(`artists.${basis}`)}
                  </MenuItemRadio>
                ))}
              </MenuGroup>
            </MenuList>
          </MenuSurface>
        </Menu>
      </div>
      {(tidy || catalog.issues.size > 0) && (
        <ToggleButton
          className={mergeClasses(styles.end, controls.icon)}
          appearance="subtle"
          icon={<Broom20Regular />}
          checked={tidy}
          onClick={() => onTidy(!tidy)}
        >
          {t('artists.tidy', { count: catalog.issues.size })}
        </ToggleButton>
      )}
    </div>
  );
}
