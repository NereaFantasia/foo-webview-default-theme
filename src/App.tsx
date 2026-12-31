import { Provider } from 'jotai/react';
import { lazy, Suspense, useMemo } from 'react';
import { CommandsContext } from './nav/useCommand.ts';
import { PlayingMark } from './track/PlayingMark.tsx';
import { trackKeyOf } from './playback/playbackContract.ts';
import { playingAudibleAtom, playingTrackKeyAtom } from './playback/playingTrack.ts';
import { TableContext } from './table/tableContext.ts';
import { TrackDragCard } from './track/drop/TrackDragCard.tsx';
import { AppToasts } from './shell/AppToasts.tsx';
import { FileDropHint } from './shell/drag/FileDropHint.tsx';
import { EditContextMenu } from './kit/edit-menu/EditContextMenu.tsx';
import type { AppServices } from './app/services.ts';
import { MainWindow } from './shell/MainWindow.tsx';
import { ShellSlotsContext } from './shell/shellSlots.ts';
import { SHELL_SLOTS } from './app/shellSlots.ts';
import { ImmersivePreload } from './app/pages.ts';
import { ServicesContext, serviceMap } from './kit/useService.ts';
import { ThemeRoot } from './theme/ThemeRoot.tsx';
import { SearchRoot } from './library/search/SearchRoot.tsx';
import { BiographyRoot } from './app/BiographyRoot.tsx';
import { VideoRoot } from './app/VideoRoot.tsx';
import { SongRoot } from './app/SongRoot.tsx';
import { TrackInfoRoot } from './app/TrackInfoRoot.tsx';
import { HomeRoot } from './app/HomeRoot.tsx';
import { UpdateRoot } from './app/UpdateRoot.tsx';
import { LibraryMirrorRoot } from './app/LibraryMirrorRoot.tsx';
import { OnboardingDialog } from './settings/onboarding/OnboardingDialog.tsx';
import { AutoplaylistEditHost } from './playlist/PlaylistAutoplaylistEdit.tsx';
import { FavoriteToDialogHost } from './track/FavoriteToDialog.tsx';
import { SendToDialogHost } from './track/SendToMenu.tsx';
import { AlbumInfoDialogHost } from './library/album-info/AlbumInfoDialog.tsx';
import { DownloadConfirmHost } from './track/download/DownloadConfirmHost.tsx';
import { AppleLibraryRemovalHost } from './track/AppleLibraryRemovalHost.tsx';
import { WindowRoot } from './app/WindowRoot.tsx';
import { LyricsRoot } from './app/LyricsRoot.tsx';
import { ImmersiveSettingsContext } from './settings/immersiveSettingsContext.ts';

const ImmersiveSettings = lazy(() =>
  import('./app/ImmersiveSettings.tsx').then(({ ImmersiveSettings }) => ({
    default: ImmersiveSettings,
  })),
);

export interface AppProps {
  services: AppServices;
}

/** 页面组装入口：接上 store、服务与主题，再挂主窗与全应用共用的轻提示；不放业务逻辑 */
export function App({ services }: AppProps) {
  const table = useMemo(
    () => ({
      drops: services.drops,
      ratings: services.ratings,
      fields: services.trackFields,
      playingKey: playingTrackKeyAtom,
      audible: playingAudibleAtom,
      trackKey: trackKeyOf,
      PlayingMark,
    }),
    [services.drops, services.ratings, services.trackFields],
  );
  const serviceTable = useMemo(() => serviceMap(services.bindings), [services]);
  return (
    <Provider store={services.store}>
      <ServicesContext value={serviceTable}>
        <CommandsContext value={services.commands}>
          <TableContext value={table}>
            <ThemeRoot>
              <LyricsRoot services={services}>
                <SongRoot>
                  <TrackInfoRoot services={services}>
                    <BiographyRoot services={services}>
                      <SearchRoot>
                        <VideoRoot services={services}>
                          <HomeRoot services={services}>
                            <UpdateRoot>
                              <ImmersiveSettingsContext
                                value={
                                  <Suspense fallback={null}>
                                    <ImmersiveSettings />
                                  </Suspense>
                                }
                              >
                                <LibraryMirrorRoot>
                                  <ShellSlotsContext value={SHELL_SLOTS}>
                                    <WindowRoot>
                                      <MainWindow />
                                      <ImmersivePreload />
                                    </WindowRoot>
                                  </ShellSlotsContext>
                                </LibraryMirrorRoot>
                                <AppToasts />
                                <FileDropHint />
                                <TrackDragCard />
                                <EditContextMenu />
                                <OnboardingDialog />
                                <AutoplaylistEditHost />
                                <SendToDialogHost />
                                <FavoriteToDialogHost />
                                <DownloadConfirmHost />
                                <AlbumInfoDialogHost />
                                <AppleLibraryRemovalHost />
                              </ImmersiveSettingsContext>
                            </UpdateRoot>
                          </HomeRoot>
                        </VideoRoot>
                      </SearchRoot>
                    </BiographyRoot>
                  </TrackInfoRoot>
                </SongRoot>
              </LyricsRoot>
            </ThemeRoot>
          </TableContext>
        </CommandsContext>
      </ServicesContext>
    </Provider>
  );
}
