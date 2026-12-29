import { useAtomValueRawSync } from 'jotai/react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import type { MusicArtist } from '../../server/musicObjects.ts';
import { BiographyArticle, type AboutRow } from '../biography/article/BiographyArticle.tsx';
import { BiographyPanel } from '../biography/BiographyPanel.tsx';
import type { ReleaseLayout } from './artistReleases.ts';
import type { OnlineArtistBiography } from './onlineArtistBiography.ts';
import styles from './OnlineArtistPage.module.css';

/**
 * 在线艺人页的「关于」：简介、曲风与身份确认照本地艺人页，数据来自 Apple 或 Last.fm（来源是设置里的全局项）；
 * 专辑数、曲目数与发行年份取自平台，没给的项不出。简介服务没装配好时只画这几项
 */
export function OnlineArtistAbout({
  owner,
  bio,
  releases,
  avatar,
}: {
  readonly owner: MusicArtist;
  readonly bio: OnlineArtistBiography | null;
  /** 这位艺人的全部发行；没取完时为 null，数目还不准 */
  readonly releases: ReleaseLayout | null;
  readonly avatar: string | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const format = new Intl.NumberFormat(locale);
  const albums = releases?.albums.length ?? owner.albumCount;
  const years = releases
    ? [...releases.albums, ...releases.singles, ...releases.compilations]
        .flatMap((album) => album.releaseDate?.slice(0, 4) ?? [])
        .sort()
    : [];
  const first = years[0];
  const last = years.at(-1);
  const rows: AboutRow[] = [];
  if (albums)
    rows.push({
      label: t('artistAlbums.tab.albums'),
      value: t('artists.albumFigure', { count: format.format(albums) }),
    });
  if (releases?.singles.length)
    rows.push({
      label: t('artistAlbums.tab.singles'),
      value: t('artists.albumFigure', { count: format.format(releases.singles.length) }),
    });
  if (owner.trackCount)
    rows.push({
      label: t('artists.songs'),
      value: t('artists.songFigure', { count: format.format(owner.trackCount) }),
    });
  if (first && last)
    rows.push({
      label: t('artists.releaseYears'),
      value: first === last ? first : `${first} – ${last}`,
    });
  return (
    <div className={styles.about} data-artist-about>
      <About name={owner.name} bio={bio} rows={rows} avatar={avatar} />
    </div>
  );
}

function About({
  name,
  bio,
  rows,
  avatar,
}: {
  readonly name: string;
  readonly bio: OnlineArtistBiography | null;
  readonly rows: readonly AboutRow[];
  readonly avatar: string | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  if (bio) return <AboutPanel name={name} bio={bio} rows={rows} avatar={avatar} />;
  return (
    <>
      <h2 className={styles.heading}>{t('artists.about')}</h2>
      <BiographyArticle
        name={name}
        document={null}
        details={null}
        facts={[]}
        rows={rows}
        t={t}
        onOpen={() => {}}
      />
    </>
  );
}

function AboutPanel({
  name,
  bio,
  rows,
  avatar,
}: {
  readonly name: string;
  readonly bio: OnlineArtistBiography;
  readonly rows: readonly AboutRow[];
  readonly avatar: string | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const subject = useAtomValueRawSync(bio.subject);
  const current = useAtomValueRawSync(bio.current);
  const language = useAtomValueRawSync(bio.language);
  const source = useAtomValueRawSync(bio.sourcePrefs.source);
  // 合辑类的名字与不合格的名字没有键，不联网，只画标题与平台给的几项
  if (subject === null) return <About name={name} bio={null} rows={rows} avatar={avatar} />;
  return (
    <BiographyPanel
      matchSource="platform"
      heading={t('artists.about')}
      artist={subject}
      name={current?.name ?? name}
      avatar={avatar}
      rows={rows}
      language={language}
      service={bio.service}
      identity={bio.identity}
      source={source}
      appleIdentity={bio.appleIdentity}
      sourcePrefs={bio.sourcePrefs}
      prefs={bio.prefs}
      t={t}
      onRefresh={bio.refresh}
      onOpenSettings={bio.openSettings}
    />
  );
}
