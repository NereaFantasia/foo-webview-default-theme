import { Link } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { BiographyArticle, type AboutRow } from '../../biography/article/BiographyArticle.tsx';
import { BiographyPanel } from '../../biography/BiographyPanel.tsx';
import { useArtists } from '../artistsContext.ts';
import { matchSimilar } from '../artistTops.ts';
import { ArtistMissingAlbums } from './ArtistMissingAlbums.tsx';
import { ArtistPhotoGallery } from '../photos/ArtistPhotoGallery.tsx';
import styles from './ArtistAbout.module.css';

/** 媒体库里的统计：专辑、参与、曲目、时长与年份；不联网，合辑也有 */
function useLibraryRows(): readonly AboutRow[] {
  const services = useArtists();
  const name = useAtomValueRawSync(services.places.selected);
  const state = useAtomValueRawSync(services.detail.state);
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const summary = state.subject === name ? state.detail?.summary : undefined;
  if (!summary) return [];
  const count = new Intl.NumberFormat(locale);
  const hours = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'hour',
    maximumFractionDigits: 1,
  });
  const albums = (value: number) => t('artists.albumFigure', { count: count.format(value) });
  return [
    { label: t('artistAlbums.tab.albums'), value: albums(summary.ownAlbums) },
    ...(summary.guestAlbums > 0
      ? [{ label: t('artists.guest'), value: albums(summary.guestAlbums) }]
      : []),
    {
      label: t('artists.songs'),
      value: t('artists.songFigure', { count: count.format(summary.tracks) }),
    },
    { label: t('table.duration'), value: hours.format(summary.duration / 3600) },
    ...(summary.firstYear
      ? [
          {
            label: t('artists.releaseYears'),
            value:
              summary.lastYear === summary.firstYear
                ? summary.firstYear
                : `${summary.firstYear} – ${summary.lastYear}`,
          },
        ]
      : []),
  ];
}

/** 常合作艺人一行，合辑没有 */
function Collaborators() {
  const services = useArtists();
  const name = useAtomValueRawSync(services.places.selected);
  const state = useAtomValueRawSync(services.detail.state);
  const t = useAtomValueRawSync(translateAtom);
  const people = (state.subject === name && state.detail?.collaborators) || [];
  if (!people.length) return null;
  return (
    <p className={styles.collaborators} data-artist-facts>
      {t('artists.collaborators')}{' '}
      {people.slice(0, 5).map((artist, at) => (
        <span key={artist.name}>
          {at > 0 && t('album.nameSeparator')}
          <Link onClick={() => services.places.open(artist.name)}>{artist.name}</Link>
        </span>
      ))}
    </p>
  );
}

export function ArtistAbout() {
  const { biography, compilation, catalog, places, prefs } = useArtists();
  const rows = useLibraryRows();
  const photos = useAtomValueRawSync(biography.photos.state);
  const { portraits } = useAtomValueRawSync(prefs.state);
  const known = useAtomValueRawSync(catalog.all);
  const state = useAtomValueRawSync(biography.service.state);
  const images = useAtomValueRawSync(biography.artistImages.state);
  const links = useMemo(
    () =>
      new Map(
        matchSimilar(
          state.details?.similar ?? [],
          known.map((row) => row.name),
        ).flatMap((item) =>
          item.local
            ? [
                [
                  item.artist,
                  () => {
                    if (item.local) places.open(item.local);
                  },
                ] as const,
              ]
            : [],
        ),
      ),
    [state.details, known, places],
  );
  const subject = useAtomValueRawSync(biography.subject);
  const language = useAtomValueRawSync(biography.language);
  const source = useAtomValueRawSync(biography.sourcePrefs.source);
  const combined = useAtomValueRawSync(compilation);
  const t = useAtomValueRawSync(translateAtom);
  // 合辑不联网，「关于」里只有本地统计，标题自己画
  if (combined || subject === null)
    return (
      <div className={styles.root} data-artist-about>
        <h2 className={styles.heading}>{t('artists.about')}</h2>
        <BiographyArticle
          name=""
          document={null}
          details={null}
          facts={[]}
          rows={rows}
          t={t}
          onOpen={() => {}}
        />
      </div>
    );
  const pictures = photos.artist === subject ? photos.photos : [];
  const avatar = pictures.find((photo) => photo.key === portraits[subject]) ?? pictures[0];
  return (
    <div className={styles.root} data-artist-about>
      <BiographyPanel
        heading={t('artists.about')}
        artist={subject}
        avatar={avatar?.url}
        rows={rows}
        language={language}
        service={biography.service}
        identity={biography.identity}
        source={source}
        appleIdentity={biography.appleIdentity}
        sourcePrefs={biography.sourcePrefs}
        prefs={biography.prefs}
        artistLinks={links}
        artistImages={images}
        t={t}
        onRefresh={biography.refresh}
        onOpenSettings={biography.openSettings}
      />
      <Collaborators />
      <ArtistMissingAlbums key={`albums:${subject}`} />
      <ArtistPhotoGallery key={`photos:${subject}`} />
    </div>
  );
}
