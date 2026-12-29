import { useAtomValueRawSync, useSetAtom } from 'jotai/react';
import { useCallback, useState } from 'react';
import type { MessageKey } from '../../../i18n/en.ts';
import { translateAtom } from '../../../i18n/locale.ts';
import { briefNoticeAtom } from '../../../kit/briefNotice.ts';
import type { MusicAlbum } from '../../../server/musicObjects.ts';
import { InfoAction, InfoSection } from '../../../track/info/InfoParts.tsx';
import type { RailPager } from '../../home/HomeRail.tsx';
import { OnlineObjectMenu } from '../../search/online/OnlineObjectMenu.tsx';
import { OnlineAlbumTile, refKey } from '../../search/online/OnlineTiles.tsx';
import { useOnlineTileActions } from '../../search/online/useOnlineTileActions.ts';
import { CardPager, CardRail } from './CardRail.tsx';
import styles from './PlatformSection.module.css';

/** 在线曲目的艺人在平台上的专辑、单曲与合集，新的在前；没有时不显示，读取失败时写明并提供重试 */
export function PlatformSection({
  albums,
  failed,
  onRetry,
}: {
  readonly albums: readonly MusicAlbum[];
  readonly failed: boolean;
  onRetry(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const setBrief = useSetAtom(briefNoticeAtom);
  const setNotice = useCallback(
    (text: MessageKey | null) => setBrief(text && { text }),
    [setBrief],
  );
  const { tileActions, menu, closeMenu } = useOnlineTileActions(setNotice);
  const [pager, setPager] = useState<RailPager | null>(null);
  if (!albums.length && !failed) return null;
  return (
    <InfoSection
      title={t('artists.own')}
      name="platform-albums"
      action={pager && <CardPager pager={pager} />}
    >
      {failed ? (
        <div className={styles.note} role="status">
          <span>{t('artistAlbums.failed')}</span>
          <InfoAction onClick={onRetry}>{t('biography.retry')}</InfoAction>
        </div>
      ) : (
        <CardRail
          id="card-platform-albums"
          label={t('artists.own')}
          items={albums}
          keyOf={refKey}
          onPager={setPager}
          render={(album) => (
            <OnlineAlbumTile
              album={album}
              detail={album.releaseDate?.slice(0, 4) ?? ''}
              {...tileActions(album)}
            />
          )}
        />
      )}
      <OnlineObjectMenu menu={menu} onClose={closeMenu} onFailed={setNotice} />
    </InfoSection>
  );
}
