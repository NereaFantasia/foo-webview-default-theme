import { ArrowSync16Regular, Copy16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Track } from 'foo-webview-sdk';
import { trackAbilities } from '../host/trackOrigin.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import type { ContextMenuPoint } from '../kit/context-menu/contextMenuGeometry.ts';
import { onlinePlayKey } from '../library/search/online/onlinePlay.ts';
import { OnlineTrackMenu } from '../library/search/online/OnlineTrackMenu.tsx';
import { onlineSongSource } from '../library/song/onlineSongSession.ts';
import { TrackMenu } from '../library/TrackMenu.tsx';
import type { AppServices } from './services.ts';
import { RightCardInformationContext } from '../shell/right-card/rightCardContext.ts';
import { shownPageOf } from '../shell/right-card/rightCard.ts';
import { TrackInfoPanel } from '../shell/track-info/TrackInfoPanel.tsx';
import { TrackInfoArtwork } from '../shell/track-info/TrackInfoArtwork.tsx';
import { createTrackInfoTarget } from '../shell/track-info/trackInfoTarget.ts';
import { infoTitle } from '../track/info/trackInfoModel.ts';
import { useObjectOpener } from '../nav/ObjectLink.tsx';
import { TablePreviewContext } from '../table/tableContext.ts';
import type { TableTrack } from '../table/tableItems.ts';
import {
  infoTrackFromRow,
  startTrackInfoIntegration,
  type TrackInfoIntegration,
} from './trackInfoIntegration.ts';
import { useService } from '../kit/useService.ts';
import { albumListKey } from '../library/album-list/albumList.ts';
import { listenHistoryKey } from '../playback/listenHistory.ts';
import { musicClientKey } from '../playback/musicClient.ts';
import { onlineInfoOf, onlineTracksAtom } from '../playback/onlineTracks.ts';
import type { MessageKey } from '../i18n/en.ts';
import type { MusicTrack } from '../server/musicObjects.ts';
import type { TrackMenuItem } from '../track/trackMenuEntries.ts';
import { analysisCacheKey } from '../server/analysisCache.ts';
import { sharedAnalysisKey } from './sharedAnalysis.ts';

function Information({
  integration,
  rightCard,
}: {
  readonly integration: TrackInfoIntegration;
  readonly rightCard: AppServices['rightCard'];
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const store = useStore();
  const opener = useObjectOpener();
  const albumList = useService(albumListKey);
  const track = useAtomValueRawSync(integration.target.track);
  const { copying } = useAtomValueRawSync(integration.service.state);
  const player = useService(onlinePlayKey);
  // 在线曲目带着平台上的记录，开在线曲目的菜单；`online` 为 null 的开曲目菜单
  const [menu, setMenu] = useState<{
    readonly handle: string;
    readonly at: ContextMenuPoint;
    readonly online: MusicTrack | null;
  } | null>(null);
  const openMenu = (track: Track, at: ContextMenuPoint) => {
    const online = onlineInfoOf(track.path, store.get(onlineTracksAtom)) ?? null;
    if (!online) {
      const { rating } = store.get(integration.service.state);
      void albumList.menu.prepare([
        {
          ...track,
          index: 0,
          title: infoTitle(track),
          rating: rating.status === 'ready' ? rating.value.rating : track.rating,
        },
      ]);
    }
    setMenu({ handle: track.handle, at, online });
  };
  const notify = useCallback((text: MessageKey) => store.set(briefNoticeAtom, { text }), [store]);
  const isCurrent = () => store.get(integration.target.track)?.handle === menu?.handle;
  const copyAll: TrackMenuItem = {
    kind: 'command',
    id: 'copy-info',
    label: t('trackInfo.copyAll'),
    icon: <Copy16Regular />,
    disabled: copying,
    onSelect: () => void integration.service.copyAll(t, locale),
  };
  return (
    <>
      <TrackInfoPanel
        service={integration.service}
        target={integration.target}
        sound={integration.sound}
        t={t}
        locale={locale}
        renderCover={(track) => <TrackInfoArtwork track={track} />}
        onTrackMenu={openMenu}
        onOpenSong={(song) => {
          // 单曲页与信息页的内容大半相同，收起右侧卡，把宽度让给单曲页
          void rightCard.recall.openAside(() => opener.open(song));
        }}
      />
      {menu?.online && (
        <OnlineTrackMenu
          menu={{ at: menu.at, tracks: [menu.online] }}
          onClose={() => setMenu(null)}
          isCurrent={isCurrent}
          extra={[copyAll]}
          onPlay={(tracks) => {
            const [picked] = tracks;
            if (picked)
              void player.play(tracks, 0, onlineSongSource(picked)).then((ok) => {
                if (!ok) notify('songs.playFailed');
              });
          }}
          onQueued={(ok) => {
            if (!ok) notify('online.queueFailed');
          }}
          onFailed={notify}
        />
      )}
      {menu && !menu.online && (
        <TrackMenu
          at={menu.at}
          onClose={() => setMenu(null)}
          isCurrent={isCurrent}
          extra={[
            copyAll,
            ...(track && trackAbilities(track.path).opensLocally
              ? [
                  {
                    kind: 'command' as const,
                    id: 'reread-info',
                    label: t('trackInfo.refresh'),
                    icon: <ArrowSync16Regular />,
                    onSelect: () => integration.service.refresh(),
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  );
}

export function TrackInfoRoot({
  services,
  children,
}: {
  readonly services: AppServices;
  readonly children: ReactNode;
}) {
  const { store, rightCard } = services;
  const music = useService(musicClientKey);
  const listens = useService(listenHistoryKey);
  const analysis = useService(sharedAnalysisKey);
  const cache = useService(analysisCacheKey);
  const replaying = useRef(false);
  const remembered = useMemo(() => new Map<string, Track>(), []);
  const remember = useCallback(
    (track: Track) => {
      const key = `preview:${track.handle}`;
      remembered.delete(key);
      remembered.set(key, track);
      if (remembered.size > 100) {
        const oldest = remembered.keys().next().value;
        if (oldest !== undefined) remembered.delete(oldest);
      }
      return key;
    },
    [remembered],
  );
  const target = useMemo(
    () =>
      createTrackInfoTarget(store, rightCard.deps.current, (source, track) => {
        if (replaying.current || shownPageOf(store.get(rightCard.card.view)) !== 'info') return;
        const subject = source === 'preview' && track ? remember(track) : 'playing';
        rightCard.card.history.navigate({ id: 'info', subject });
      }),
    [store, rightCard, remember],
  );
  useEffect(
    () =>
      rightCard.card.history.registerSubject('info', {
        current: () => {
          const track = store.get(target.preview);
          return store.get(target.source) === 'preview' && track ? remember(track) : 'playing';
        },
        exists: (subject) => subject === 'playing' || remembered.has(subject),
        enter: (subject) => {
          replaying.current = true;
          try {
            const track = remembered.get(subject);
            if (subject === 'playing') target.follow('playing');
            else if (track) target.select(track);
          } finally {
            replaying.current = false;
          }
        },
      }),
    [rightCard, store, target, remember, remembered],
  );
  const [integration, setIntegration] = useState<TrackInfoIntegration | null>(null);
  const select = useCallback((row: TableTrack) => target.select(infoTrackFromRow(row)), [target]);
  useEffect(() => {
    const next = startTrackInfoIntegration(
      { store, rightCard, music, listens, sound: { analysis, cache } },
      target,
    );
    setIntegration(next);
    return () => next.dispose();
  }, [store, rightCard, music, listens, analysis, cache, target]);
  return (
    <TablePreviewContext value={select}>
      <RightCardInformationContext
        value={integration && <Information integration={integration} rightCard={rightCard} />}
      >
        {children}
      </RightCardInformationContext>
    </TablePreviewContext>
  );
}
