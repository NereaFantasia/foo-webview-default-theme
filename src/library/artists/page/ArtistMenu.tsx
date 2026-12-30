import {
  Add16Regular,
  ArrowShuffle16Regular,
  Collections16Regular,
  Copy16Regular,
  EyeOff16Regular,
  Info16Regular,
  Library16Regular,
  Merge16Regular,
  MusicNote216Regular,
  Next16Regular,
  Person16Regular,
  Play16Regular,
  Rename16Regular,
  TagAdd16Regular,
  TextBulletListTree16Regular,
} from '@fluentui/react-icons';
import { useService } from '../../../kit/useService.ts';
import { albumInfoEntryKey } from '../../../track/albumInfoEntry.ts';
import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState, type ReactElement } from 'react';
import type { LibraryTrack } from 'foo-webview-sdk';
import { translateAtom } from '../../../i18n/locale.ts';
import { playNextBlockedAtom } from '../../../playback/playSequence.ts';
import { ContextMenu } from '../../../kit/context-menu/ContextMenu.tsx';
import type {
  ContextMenuEntry,
  ContextMenuCommand,
} from '../../../kit/context-menu/contextMenuItems.ts';
import { readSendTargets, type SendTarget } from '../../../track/trackListActions.ts';
import { divider, sendToItems } from '../../../track/trackMenuEntries.ts';
import { useSendToMore } from '../../../track/SendToMenu.tsx';
import { useArtists } from '../artistsContext.ts';
import { artistQuery } from '../artistActions.ts';
import { isCompilation } from '../artistNames.ts';
import type { ArtistBasis } from '../artistPrefs.ts';

export interface ArtistMenuProps {
  readonly names: readonly string[];
  readonly at: { readonly x: number; readonly y: number };
  onClose(): void;
  onAbout(): void;
  onRename(names: readonly string[], target: string, basis: ArtistBasis): void;
}
export function ArtistMenu(props: ArtistMenuProps) {
  const services = useArtists();
  const t = useAtomValueRawSync(translateAtom);
  const playNextBlocked = useAtomValueRawSync(playNextBlockedAtom);
  const catalog = useAtomValueRawSync(services.catalog.state);
  const all = useAtomValueRawSync(services.catalog.all);
  const basis = useAtomValueRawSync(services.catalog.basisOf)(props.names);
  const marked = useAtomValueRawSync(services.tidy.compilations);
  const busy = useAtomValueRawSync(services.actions.busy);
  const biography = useAtomValueRawSync(services.biography.service.state);
  const [targets, setTargets] = useState<readonly SendTarget[]>([]);
  const openSendTo = useSendToMore();
  const [tracks, setTracks] = useState<readonly LibraryTrack[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void readSendTargets(fb).then((next) => {
      if (active) setTargets(next);
    });
    void services.actions.tracksOf(props.names).then((next) => {
      if (active) {
        setTracks(next);
        setFailed(next === null);
      }
    });
    return () => {
      active = false;
    };
  }, [props.names, services]);
  const exactAlbumField =
    basis !== 'albumArtist' ||
    (tracks !== null &&
      tracks.every(
        (track) => (track.albumArtists.length ? track.albumArtists : track.artists).length <= 1,
      ));
  const query = exactAlbumField
    ? artistQuery(
        props.names,
        basis,
        all.map((row) => row.name),
      )
    : null;
  const first = props.names[0] ?? '';
  const name = props.names.map((name) => name || t('artists.unknown')).join(', ');
  const available = !!tracks?.length && !busy;
  const albumInfo = useService(albumInfoEntryKey);
  const albums = tracks ? albumInfo.albumsOf(tracks) : [];
  const command = (
    id: string,
    label: string,
    icon: ReactElement,
    onSelect: () => void,
    disabled = false,
    reason?: string,
  ): ContextMenuCommand => ({ kind: 'command', id, label, icon, onSelect, disabled, reason });
  const issue = catalog.issues.get(first)?.find((issue) => issue.kind === 'duplicate');
  const sending = {
    sendTo: (target: SendTarget) => void services.actions.send(props.names, target),
    sendToNew: () => void services.actions.send(props.names),
  };
  const single = props.names.length === 1;
  const compilation = isCompilation(first, marked);
  const unsupported = query === null ? t('artists.queryUnsupported') : undefined;
  const items: ContextMenuEntry[] = [
    ...(!tracks
      ? [
          {
            kind: 'status' as const,
            id: 'loading',
            label: t(failed ? 'artists.failed' : 'artists.loading'),
          },
        ]
      : []),
    command(
      'play',
      t('artists.play'),
      <Play16Regular />,
      () => void services.actions.play(props.names, false, tracks ?? undefined),
      !available,
    ),
    command(
      'shuffle',
      t('artists.shuffle'),
      <ArrowShuffle16Regular />,
      () => void services.actions.play(props.names, true, tracks ?? undefined),
      !available,
    ),
    command(
      'next',
      t('album.playNext'),
      <Next16Regular />,
      () => void services.actions.queue(props.names, true),
      !available || playNextBlocked,
      playNextBlocked ? t('context.playNextShuffled') : undefined,
    ),
    command(
      'queue',
      t('album.enqueue'),
      <Add16Regular />,
      () => void services.actions.queue(props.names, false),
      !available,
    ),
    divider('play-divider'),
    {
      kind: 'submenu',
      id: 'send',
      label: t('artists.send'),
      icon: <TextBulletListTree16Regular />,
      disabled: !available,
      items: sendToItems(t, targets, sending, () => openSendTo(targets, sending.sendTo)),
    },
    command(
      'autoplaylist',
      t('artists.autoplaylist'),
      <Library16Regular />,
      () => {
        if (query) void services.actions.autoplaylist(props.names, query);
      },
      query === null,
      unsupported,
    ),
    divider('keep-divider'),
    command(
      'songs',
      t('artists.openSongs'),
      <MusicNote216Regular />,
      () => {
        if (query) services.actions.openSongs(query);
      },
      query === null,
      unsupported,
    ),
    ...(single && biography.document
      ? [command('about', t('artists.about'), <Person16Regular />, props.onAbout)]
      : []),
    divider('go-to-divider'),
    ...(props.names.every(Boolean)
      ? [
          command(
            'rename',
            t(single ? 'artists.rename' : 'artists.merge'),
            single ? <Rename16Regular /> : <Merge16Regular />,
            () =>
              props.onRename(
                props.names,
                issue?.kind === 'duplicate' ? issue.target : first,
                basis,
              ),
            !available,
          ),
        ]
      : []),
    ...(single && first
      ? [
          command(
            'compilation',
            t(compilation ? 'artists.unmarkCompilation' : 'artists.markCompilation'),
            <Collections16Regular />,
            () => services.tidy.mark(first, !compilation),
            isCompilation(first),
          ),
        ]
      : []),
    ...(props.names.some((name) => catalog.issues.has(name))
      ? [
          command('ignore', t('artists.ignore'), <EyeOff16Regular />, () =>
            services.tidy.ignore(props.names),
          ),
        ]
      : []),
    divider('page-divider'),
    command(
      'copy',
      t('artists.copy'),
      <Copy16Regular />,
      () => void services.actions.copy(props.names),
    ),
    ...(albums.length
      ? [
          command('album-info', t('albumInfo.title'), <TagAdd16Regular />, () =>
            albumInfo.open(albums),
          ),
        ]
      : []),
    ...(props.names.every(Boolean)
      ? [
          command(
            'properties',
            t('artists.properties'),
            <Info16Regular />,
            () => {
              if (tracks) void services.writes.properties(tracks);
            },
            !available,
          ),
        ]
      : []),
  ];
  return (
    <ContextMenu
      modal
      at={props.at}
      targetKey={JSON.stringify(props.names)}
      title={name}
      items={items}
      backLabel={t('artists.title')}
      isCurrent={() => props.names.every((name) => all.some((row) => row.name === name))}
      onClose={props.onClose}
    />
  );
}
