import { useAtomValueRawSync } from 'jotai/react';
import { useMemo, useState } from 'react';
import { albumKeyOf, albumYearOf, type Album } from '../../../host/libraryContract.ts';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { useService } from '../../../kit/useService.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import {
  InfoAction,
  InfoFigures,
  InfoSection,
  InfoTable,
  NO_READING,
} from '../../../track/info/InfoParts.tsx';
import { albumDetailKey } from '../../album-detail/albumDetail.ts';
import { AlbumColorTheme } from '../../AlbumColorTheme.tsx';
import { AlbumMenu } from '../../AlbumMenu.tsx';
import { albumsAtom } from '../../albums.ts';
import { albumsKey } from '../../albumServices.ts';
import { AlbumTileArt } from '../../cover-tile/AlbumTileArt.tsx';
import { ObjectTile } from '../../cover-tile/ObjectTile.tsx';
import type { RailPager } from '../../home/HomeRail.tsx';
import type { BiographyLibraryService } from '../local/biographyLibrary.ts';
import { CardPager, CardRail } from './CardRail.tsx';
import styles from './LibrarySection.module.css';

/** 时长的数值与单位：一小时以上写小时，不到的写分钟 */
export function durationFigure(
  seconds: number,
  locale: string,
): { readonly value: string; readonly unit: string } {
  const hours = seconds >= 3600;
  const parts = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: hours ? 'hour' : 'minute',
    unitDisplay: 'short',
    maximumFractionDigits: hours ? 1 : 0,
  }).formatToParts(hours ? seconds / 3600 : seconds / 60);
  const text = (unit: boolean) =>
    parts
      .filter((part) => part.type !== 'literal' && (part.type === 'unit') === unit)
      .map((part) => part.value)
      .join('');
  return { value: text(false), unit: text(true) };
}

/** 「媒体库」：这位艺人的专辑数、曲目数与时长，下面是其名下专辑的横排，新的在前。媒体库里没有这位艺人时不显示 */
export function LibrarySection({
  service,
  artist,
}: {
  readonly service: BiographyLibraryService;
  readonly artist: string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const { summary, failed, truncated } = useAtomValueRawSync(service.state);
  const { albums } = useAtomValueRawSync(albumsAtom);
  const own = useMemo(
    () =>
      albums
        .filter((album) => album.albumArtist === artist)
        .sort((a, b) => albumYearOf(b).localeCompare(albumYearOf(a))),
    [albums, artist],
  );
  const [pager, setPager] = useState<RailPager | null>(null);
  if (!summary?.tracks && !own.length && !failed) return null;
  const count = new Intl.NumberFormat(locale);
  // 只在别人的专辑里出现的艺人没有自己的专辑，不写 0
  const owned = summary?.albums ?? own.length;
  const duration = summary && durationFigure(summary.duration, locale);
  return (
    <InfoSection
      title={t('biography.library')}
      name="library"
      action={pager && <CardPager pager={pager} />}
    >
      {!failed && (
        <InfoFigures
          items={[
            ...(owned ? [{ label: t('artists.own'), value: count.format(owned) }] : []),
            {
              label: t('artists.localTracks'),
              value: summary ? count.format(summary.tracks) : NO_READING,
            },
            { label: t('trackInfo.duration'), ...(duration ?? { value: NO_READING }) },
          ]}
        />
      )}
      {!!summary?.appearances && (
        <InfoTable rows={[[t('biography.appearances'), count.format(summary.appearances)]]} />
      )}
      {(failed || truncated) && (
        <div className={styles.note} role="status">
          <span>{t(failed ? 'biography.localFailed' : 'biography.localTruncated')}</span>
          {failed && (
            <InfoAction onClick={() => service.refresh()}>{t('biography.retry')}</InfoAction>
          )}
        </div>
      )}
      {own.length > 0 && <AlbumRail key={artist} albums={own} onPager={setPager} />}
    </InfoSection>
  );
}

function AlbumRail({
  albums,
  onPager,
}: {
  readonly albums: readonly Album[];
  onPager(pager: RailPager | null): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const services = useService(albumsKey);
  const detail = useService(albumDetailKey);
  const [menuAt, setMenuAt] = useState<TablePoint | null>(null);
  return (
    <>
      <CardRail
        id="card-albums"
        label={t('artists.own')}
        items={albums}
        keyOf={albumKeyOf}
        onPager={onPager}
        render={(album) => (
          <ObjectTile
            art={<AlbumTileArt album={album} />}
            title={album.name}
            detail={albumYearOf(album)}
            dataset={{ 'data-card-album': album.name }}
            keysTheme={(keys) => <AlbumColorTheme album={album}>{keys}</AlbumColorTheme>}
            onOpen={() => detail.open(album)}
            onPlay={() => void services.actions.play(album)}
            onMenu={(at) => {
              void services.menu.prepare([album]);
              setMenuAt(at);
            }}
          />
        )}
      />
      <AlbumMenu at={menuAt} onClose={() => setMenuAt(null)} />
    </>
  );
}
