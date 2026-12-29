import { useAtomValueRawSync } from 'jotai/react';
import { atom, type Atom } from 'jotai/vanilla';
import { useContext, useMemo } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { useObjectOpener } from '../nav/ObjectLink.tsx';
import type { ObjectRef } from '../nav/objectRef.ts';
import { sidebarViewAtom } from '../nav/sidebar/sidebarView.ts';
import { playerBarStyleAtom, playerShellOf, titlebarHeightOf } from '../theme/playerBarStyle.ts';
import { InfoCopyContext } from '../track/info/InfoCopy.tsx';
import { ArtistsContext } from '../library/artists/artistsContext.ts';
import type { ArtistRow } from '../library/artists/artistIndex.ts';
import type { ArtistPrefs } from '../library/artists/artistPrefs.ts';
import { matchSimilar } from '../library/artists/artistTops.ts';
import { BiographyCard } from '../library/biography/card/BiographyCard.tsx';
import { CardPhotos } from '../library/biography/card/CardPhotos.tsx';
import { LibrarySection } from '../library/biography/card/LibrarySection.tsx';
import { PlatformSection } from '../library/biography/card/PlatformSection.tsx';
import { PeopleSection, type CardPerson } from '../library/biography/card/PeopleSection.tsx';
import type { AppServices } from './services.ts';
import type { BiographyIntegration } from './biographyIntegration.ts';

const NO_ARTISTS: Atom<readonly ArtistRow[]> = atom([]);
const NO_PORTRAITS: Atom<Pick<ArtistPrefs, 'portraits'>> = atom({ portraits: {} });

/** 右侧卡的艺人视图：正在播放那首歌的艺人，多位时可切换 */
export function BiographyContent({
  integration,
  rightCard,
}: {
  readonly integration: BiographyIntegration;
  readonly rightCard: Pick<AppServices['rightCard'], 'recall'>;
}) {
  const input = useAtomValueRawSync(integration.input);
  const language = useAtomValueRawSync(integration.language);
  const source = useAtomValueRawSync(integration.sourcePrefs.source);
  const artists = useAtomValueRawSync(integration.artists);
  const name = useAtomValueRawSync(integration.artist);
  const ref = useAtomValueRawSync(integration.onlineRef);
  const searching = useAtomValueRawSync(integration.searching);
  const avatar = useAtomValueRawSync(integration.platformAvatar);
  const platform = useAtomValueRawSync(integration.platformAlbums);
  const { photos } = useAtomValueRawSync(integration.photos.state);
  // 艺人页上「设为头像」的选择在这里同样生效
  const artistsPrefs = useContext(ArtistsContext)?.prefs.state ?? NO_PORTRAITS;
  const preferred = useAtomValueRawSync(artistsPrefs).portraits[name ?? ''];
  const photo = photos.find((item) => item.key === preferred) ?? photos[0];
  const { tier, singleRow } = useAtomValueRawSync(sidebarViewAtom);
  const shell = playerShellOf(useAtomValueRawSync(playerBarStyleAtom), tier === 'wide', singleRow);
  const opener = useObjectOpener();
  const page: ObjectRef | null = !name
    ? null
    : ref
      ? { kind: 'onlineList', list: { kind: 'artist', ref, title: name } }
      : { kind: 'artist', name };
  return (
    <InfoCopyContext value={integration.copy}>
      <BiographyCard
        artist={input?.artist ?? null}
        {...(name ? { name } : {})}
        {...(ref ? { matchSource: 'platform' as const } : {})}
        language={language}
        service={integration.service}
        identity={integration.identity}
        source={source}
        appleIdentity={integration.appleIdentity}
        sourcePrefs={integration.sourcePrefs}
        prefs={integration.prefs}
        artists={artists}
        onSelect={integration.select}
        follow={avatar.owner}
        onOpenArtist={
          page && !opener.isHere(page)
            ? // 艺人页与这里的内容大半相同，收起右侧卡，把宽度让给艺人页
              () => void rightCard.recall.openAside(() => opener.open(page))
            : undefined
        }
        onOpenSettings={integration.openSettings}
        onRefresh={integration.refresh}
        avatar={photo?.url ?? avatar.url ?? undefined}
        photos={
          <CardPhotos
            service={integration.photos}
            name={name ?? ''}
            top={titlebarHeightOf(shell)}
            avatar={avatar.url}
            searching={searching || avatar.loading}
            preferred={preferred}
            onRetry={integration.refreshPhotos}
          />
        }
      >
        {name && <LibrarySection service={integration.local} artist={name} />}
        <PlatformSection {...platform} onRetry={integration.retryPlatformAlbums} />
        <People integration={integration} />
      </BiographyCard>
    </InfoCopyContext>
  );
}

function People({ integration }: { readonly integration: BiographyIntegration }) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const images = useAtomValueRawSync(integration.artistImages.state);
  const { details } = useAtomValueRawSync(integration.service.state);
  const { summary } = useAtomValueRawSync(integration.local.state);
  // 艺人页的服务晚于这里建立；建立之前，相似艺人都按不在媒体库中处理
  const known = useAtomValueRawSync(useContext(ArtistsContext)?.catalog.all ?? NO_ARTISTS);
  const similar = useMemo(
    () =>
      matchSimilar(
        details?.similar ?? [],
        known.map((row) => row.name),
      ).map(({ artist, url, image, local }): CardPerson => {
        const albums = known.find((row) => row.name === local)?.albumCount ?? 0;
        return {
          name: artist,
          image: images.get(artist) ?? image,
          url,
          ...(local
            ? {
                local,
                note: t(plural(albums, 'biography.appleAlbumOne', 'biography.appleAlbumCount'), {
                  count: albums,
                }),
              }
            : { note: details?.source === 'apple' ? 'Apple Music' : 'Last.fm' }),
        };
      }),
    [details, known, images, t, plural],
  );
  const collaborators = (summary?.collaborators ?? []).map(({ name, tracks }): CardPerson => ({
    name,
    image: images.get(name),
    note: t(plural(tracks, 'album.menuTracksOne', 'album.menuTracks'), { count: tracks }),
  }));
  return (
    <>
      <PeopleSection title={t('biography.similar')} name="similar" people={similar} />
      <PeopleSection
        title={t('biography.collaborators')}
        name="collaborators"
        people={collaborators}
      />
    </>
  );
}
