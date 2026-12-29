import { Slider } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { ViewSection } from '../../kit/ViewPanel.tsx';
import { albumsKey } from '../albumServices.ts';
import { browserPrefsAtom, TILE_SIZE_MAX, TILE_SIZE_MIN, TILE_SIZE_STEP } from './browserPrefs.ts';

/** 视图面板里的「封面大小」一节：专辑页与收藏页共用同一个偏好，夹取与落盘归偏好服务 */
export function TileSizeSection() {
  const t = useAtomValueRawSync(translateAtom);
  const { tileSize } = useAtomValueRawSync(browserPrefsAtom);
  const albums = useService(albumsKey);
  return (
    <ViewSection label={t('album.tileSize')} value={t('album.tileSizeValue', { size: tileSize })}>
      <Slider
        aria-label={t('album.tileSize')}
        min={TILE_SIZE_MIN}
        max={TILE_SIZE_MAX}
        step={TILE_SIZE_STEP}
        value={tileSize}
        onChange={(_, data) => albums.prefs.setTileSize(data.value)}
      />
    </ViewSection>
  );
}
