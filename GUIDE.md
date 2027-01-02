English | [中文](./GUIDE.zh-CN.md)

# Default Theme User Guide

Default Theme is the default theme for [foo_ui_webview2](https://github.com/NereaFantasia/foo_ui_webview2), providing a standalone window interface for foobar2000. This guide covers theme version 0.5.2.

## Installation

### Install with the installer

Download `foo-webview-default-theme-setup-0.5.2.exe` from [GitHub Releases](https://github.com/NereaFantasia/foo-webview-default-theme/releases) or the [CNB mirror](https://cnb.cool/foo-ui-webview2/default-theme/-/releases) and run it. Choose the foobar2000 folder. The installer adds the foo_ui_webview2 component and the theme without changing foobar2000's configuration. An installed component of the same or a newer version is kept, and the files of an existing theme are left unchanged.

Start foobar2000 and, when it asks which user interface module to use, select `Webview2 UI`. If it does not ask and the interface does not change, select `Webview2 UI` as the user interface under `File > Preferences > Display`.

The installer is unsigned, so Windows SmartScreen asks for confirmation; select More info, then Run anyway. The installer requires x64 Windows and foobar2000 2.0 or later, and supports both 32-bit and 64-bit foobar2000. If WebView2 Runtime is missing, the installer displays a notice and can open the download page, and installation continues.

To install without the installer, follow the manual steps below.

### Install the component

Requires foo_ui_webview2 **2.4.0 or later**. Older component versions cannot run this theme. Follow the [component installation guide](https://nereafantasia.github.io/foo_ui_webview2/how-to/install).

After installing the component, select `Webview2 UI` as the user interface in foobar2000's display preferences. The theme cannot run inside Default UI (DUI) or Columns UI (CUI) panels.

### Install the theme

1. Download `foo-webview-default-theme-0.5.2.zip` from [GitHub Releases](https://github.com/NereaFantasia/foo-webview-default-theme/releases) or the [CNB mirror](https://cnb.cool/foo-ui-webview2/default-theme/-/releases).
2. Open `File > Preferences > Display > WebView2 UI`. Use template management to create a new template for the theme, then open its folder.
3. Extract the installation package into that folder, replacing the new template's placeholder page. Keep `index.html` directly inside the template folder, not an extra subfolder.
4. Select that template in preferences and apply the settings.

Template folders are stored under `<profile>\webview-ui\<template>\`. Opening the folder from the component preferences helps avoid placing files in another foobar2000 installation's profile.

`fe-0.5.2.zip` contains the frontend update, `be-0.5.2.zip` contains the local service, and runtime parts provide its execution environment. The updater handles these files; they are not first-install packages. GitHub's `Source code` archives are not installable themes either.

### Update from an earlier version

- If you have **component 2.4.0 or later**, open **Settings > About**, select **Check for updates**, download 0.5.2 and restart foobar2000. If you use theme 0.5.0 or 0.5.1, you can keep your existing component. Check **Online music modules** on the same page for updates to installed modules.
- If your **component is older than 2.4.0**, install the available updates under **Settings > About**. If your theme is older than 0.4.1, you may need to update the theme and component in several steps to reach 0.4.1. Select **Restart and install** under **Component update** to install 2.4.0, then check for theme updates again.
- To **upgrade manually**, make sure component 2.4.0 or later is installed and restart foobar2000. Extract the complete theme package over the existing template folder. Your settings and history are preserved. The installer leaves existing themes in place.

When you upgrade from 0.4.1 or earlier, the theme automatically replaces the old NetEase Cloud Music and lxserver components with separate modules. Each service is unavailable while its module downloads. Sign-ins, favorites and imported sources are preserved.

## First Launch

The setup dialog has four steps:

| Step | Contents |
| --- | --- |
| Library | Open foobar2000 preferences to add music folders |
| Appearance | Choose the player bar position, color mode and whether to follow cover colors |
| Tray and updates | Choose whether minimizing or closing the window sends it to the tray, and choose the update mode |
| Online content | Download online music modules, and choose whether to enable online lyrics and online artist biographies; also shows the local service status |

Setup can be skipped, and all of these options can be changed later in Settings. Online lyrics and online artist biographies have separate switches.

## Finding Your Way Around

| Area | Common controls |
| --- | --- |
| Navigation area | Main menu, back, forward, sidebar toggle, lyrics and queue |
| Sidebar | Global search, Home, Discover, Favorites, library pages, Video, playlists and Settings |
| Right panel | Queue, lyrics, track information and artist biography |
| Player bar | Playback, progress, volume, output device, mini player and immersive view |

Navigation and right-panel controls may appear in the title bar or in a row above the content, depending on the player bar position and window width. In a narrow window, the right-panel controls collapse into a single menu button.

**Find a setting** on the Settings page searches settings by name or option.

Mouse side buttons navigate back and forward. See **Settings > Shortcuts** for the keyboard and mouse controls. When the theme and foobar2000 bind the same shortcut, the theme takes priority.

Shortcuts for playback, volume, showing or minimizing the window, and the mini player can be recorded under **Playback and window (system-wide)** in **Settings > Shortcuts**. They remain effective while other programs are in front and must include Ctrl, Alt or Win. The actions for clicking, double-clicking and middle-clicking the tray icon are set under **Settings > General > System tray**.

## Browsing and Playback

Choose Albums, Artists, Genres, Songs or Folders in the sidebar, or enter keywords in the search box to search the whole library. By default the results page lists results from both the library and online music; use the source menu in the top-right corner to show only the library or a single platform.

Right-click an album to play it next or add it to the queue. A track's context menu includes ratings, navigation to its album and commands provided by foobar2000.

To add or manage music folders, open **Settings > General > Media library folders**. This opens foobar2000's own media library preferences. After adding a folder, allow the scan to finish so its tracks can appear in the theme.

Adjust ReplayGain, the DSP preset and the output buffer under **Settings > Playback**.

The **Sleep timer** under **Settings > Playback** stops playback at the set time, by default after the current track finishes. It can also be set from the context menu of the track information in the player bar. Reloading the interface or exiting foobar2000 cancels the timer. The timer does not stop a video that is playing.

Click **Output device** in the player bar to switch devices and to see the format of the current track, the state of ReplayGain and DSP, and the format sent to the device. When the player bar only has a volume button, click it and then the device name. **Bit-Perfect** appears below the device when foobar2000's built-in exclusive output is in use and the data sent to the device is identical to the source. It is not shown for other output components such as ASIO, for which this cannot be determined.

When **Deep-suspend the WebView while the main window is hidden** is turned on in the component preferences, global hotkeys and the sleep timer do not work while the window is hidden.

### Home

Home gathers quick entries, local statistics and recommendations, plus personal recommendations and radio from online platforms. Personal recommendations and radio require signing in to the platform. The **Recently played** row lists what the account played recently. When modules for several platforms are installed, use the source menu in the page header to view a single platform or all of them combined. Click **Edit Home** to drag rows into a new order or turn off unwanted rows.

**Discover** lists banners, new songs, new albums, charts and playlists from online platforms, depending on the installed modules. Without an online music source, the sidebar does not show Discover.

The theme opens on Home at startup by default. Change this with **Open at startup** under **Settings > General**. Choose **Last page** to return to the page that was open when foobar2000 closed. Most pages also restore their scroll position and filters.

The theme stores a listening history on this computer for the recommendations and statistics on Home. The history can be turned off or cleared under **Personal data** in **Settings > General**.

### Artists

Artists appear as round portraits. Open an artist to see a page with a header image, top tracks and albums; **Singles & EPs** are listed separately.

### Fill in album info

Right-click a library album and select **Fill in album info**. Check the release and track list. If the match is wrong, select **Choose another album** to search again. Select the fields you want to change, then click **Write**. For a single album, you can fill in the date, genre, label, catalog number, barcode, album artist and track numbers. Changing the album artist may change how the library groups tracks.

To work on several albums, open **Albums > More > Fill in album info**. Choose the fields to fill in and click **Start search**. Batch searches cover missing dates, genres, labels and catalog numbers. You can pause and resume a search. Check the **To review** tab, select the albums to write and confirm.

Lookups send album and artist names to MusicBrainz and to the NetEase Cloud Music and QQ Music services when their modules are available. Searching and reviewing leave files unchanged. **Writing changes the tags in your audio files.** You can undo the last write. Check the result before closing the window or starting another batch. The theme skips WAV files if changing their tags would replace characters with question marks.

### Song page

Choose **Go to song** in the context menu of a track, or click **Song page** on the Info page of the right panel. The song page displays the lyrics, waveform, loudness, spectrogram, tags and file details of the track.

- For local tracks, tags can be edited and other versions in the library can be compared.
- The spectrogram can be enlarged, recolored and saved as an image.

### Queue and stations

**Queue** in the right panel lists the upcoming tracks, which can be removed, dragged, and moved up or down. After foobar2000 restarts, the queue is restored to the last track and position in a paused state. The button at the top left of the queue page opens **Play history**, which can be searched by title, artist or album and supports multiple selection.

The following features require signing in to NetEase Cloud Music, QQ Music or Apple Music:

- **Create station**: Choose **Create station** in the context menu of a track to play similar songs. While the station is playing, choose **Restore previous queue** in the same menu to return.
- **Autoplay**: When **Autoplay** on the queue page is turned on, similar songs are added to the end of the queue as it runs low, and the existing queue is kept. Turning it off removes the added songs that have not played yet. It is off by default and works only when the playback order is **Default**.
- **Queue commands**: The **More** menu on the queue page can create a station or clear the tracks up next. Clearing can be undone and does not affect the current track.

### AutoMix

When **AutoMix** is turned on in **Settings > Playback**, the end of one song is mixed with the start of the next. Songs with suitable beats are overlapped in time with each other. The others are joined with the silence between them removed. This feature is experimental and off by default. It requires component version 2.5.0 or later and can also be switched in the **More** menu of the player bar.

Matching beats requires beat data:

- **Apple Music module**: When installed, beat data is looked up from Apple by song title and artist.
- **Beat analysis module**: Can be downloaded below **AutoMix**. It analyzes songs without beat data from Apple on this computer.

In the following cases there is no transition, and tracks change as they normally do:

| Item | No transition when |
|---|---|
| Playback order | The queue is empty and the playback order is not **Default** or **Repeat (playlist)**, or **Playback follows cursor** is on in foobar2000 |
| Stopping | Playback is set to stop after the current track |
| DSP | The crossfader or another DSP that needs to know where tracks change is active |
| Output device | The two songs have different sample rates and the output device is not **Default** |
| Album | The two songs are consecutive tracks of the same album |
| Source | CDs, internet radio, Bilibili videos and music videos from online music services |
| Channels and length | Either song is not stereo or is shorter than 30 seconds |

There may not be enough time to prepare a transition after seeking or changing the next song close to the end.

### Filters

Click **Filter** on the Songs page or a playlist page, or **Filters** on the Albums page, to display the filter pane on the left. The available values update with each other.

### Drag and drop

Albums, tracks and external files can be dragged into a playlist in the sidebar or the queue in the right panel. Drag tracks within a playlist to reorder them. Removing tracks from a playlist or sending them to another one can be undone from the notification.

### Video

Choose **Video** in the sidebar to browse videos and open their folder. In Folders, right-click a video and choose **Play and watch** to open the video page. Some formats cannot be played yet; the interface states the reason.

- **Subtitles**: SRT, VTT, ASS and SSA files with the same name as the video and text subtitles embedded in the video are listed automatically. Other files can be selected with **Load subtitle file…**. The subtitle style is set under **Settings > Video**.
- **Playback controls**: Audio–video sync adjustment, frame stepping, and going to a specific time are supported.
- **Quality**: Bilibili videos and Apple Music music videos start at the **Default quality** set under **Settings > Video**. A quality chosen on the video page applies to that video only.

### Autoplaylists and advanced queries

Set the filter conditions on the Songs page, then open **More** and choose **Create autoplaylist from these conditions**. To change the rules, choose **Edit autoplaylist** on the playlist page or in the sidebar context menu.

The query box offers syntax coloring and completion, and **Syntax reference** lists the available syntax. The search boxes on the Albums and playlist pages accept **Advanced query** too.

### Track table columns

Open **Columns** in the **View** panel of Songs, playlists, Folders and search results, then select the columns to show. The optional columns include disc number, file name, folder and composer.

### Library cache

Songs, albums and the whole-library track list are read from a local cache first, and from foobar2000 when the cache is unavailable. Under **Cache** in **Settings > General**, turn the cache off, check its size or rebuild it. Lyrics lookups are cached locally as well and are managed in the same place.

### Backing up settings

Before moving to another computer or reinstalling foobar2000, export the settings under **Backup and restore** in **Settings > General**, then import them in the same place. The backup includes local favorites, but not account sign-ins, listening history, default lyrics, the background image or the Last.fm API key. Importing replaces the current settings with those in the backup; local favorites are only added, never removed. Before importing favorites, install the online music modules for the corresponding platforms.

**Restore all default settings** is in the same place.

## Appearance and Player Bar

Open **Settings > Appearance**:

- **Color mode**: Follow the system, or choose Light or Dark.
- **Accent color**: Expand this section and enable **Follow the playing cover color**. When it is off, **Base accent color** supplies the color, with Default teal, Windows accent and Custom color options.
- **Window background**: Choose **Playing cover** to follow the current cover, or use Mica, Acrylic, Flowing palette or Image.
- **Player bar position**: Choose Bottom bar, Title bar, Floating bar or Top floating bar. Except with Title bar, the sidebar and the main view start at the top of the window. The two floating bars are located inside the main view; in a narrow window, the top floating bar moves to the bottom of the main view.
- **Player bar**: The bottom, title bar and floating positions are available in Full, Standard and Compact sizes. Displayed content such as duration, rating and the glow that follows the beat can be set individually.
- **Main view frame**: Adjust the corners, outline, shadow and margins. With the two floating bars, the main view is frameless and only the corners are adjustable.
- **Fonts**: Customize the interface font and the CJK font. Lyrics fonts and font weight are under **Settings > Lyrics**.

Cover-based accent colors and the window background are independent. When no cover color is available, the accent uses the selected base color.

Background brightness, saturation and frosted effects can be adjusted separately for light and dark modes. On Windows 10 or when native materials are unavailable, material backgrounds use the theme color background. Covers, images and the flowing palette remain available.

## Lyrics

### Local lyrics

Open **Lyrics** from the navigation area or select the right panel's lyrics tab. Local lyrics, including embedded lyrics and lyrics files, have priority by default. Under **Settings > Lyrics**, adjust the priority of local, online word-synced, line-synced and plain-text lyrics.

- Word-timed lyrics support word-by-word highlighting.
- Line-timed lyrics follow the current line. Translations are shown when included in the lyrics.
- Lyrics without timestamps are displayed as plain text, without playback highlighting.

### Online search

**Online lyrics** is off by default. When enabled, automatic selection follows the lyrics preferences. With the default local-first order, online sources are searched when local lyrics are missing. Giving an online type higher priority can trigger a search even when local lyrics are available. Tracks whose titles mark them as instrumental are not searched automatically; lyrics can still be chosen manually.

With the Chinese interface and translations shown, lyrics with a translation are preferred for songs in other languages. Word-synced lyrics without a translation use one from another source when the lines match.

To choose a result manually, open **Search lyrics** from the lyrics page, enable online lyrics and enter keywords. Use a result directly or preview its text first. To keep the choice, select the option to save it as the track's default lyrics before using it. Use **Restore automatic selection** in the lyrics menu to return to automatic selection. Candidate cover art is shown when supplied by the source.

Online sources include QQ Music, NetEase Cloud Music, Kugou Music, AMLL TTML DB, LRCLIB and lrcmux. With the Apple Music module installed, Apple Music can be added under **Sources** in **Settings > Lyrics**. Its official lyrics require a signed-in account with a subscription; otherwise it is used only to match AMLL TTML DB.

Searches use information such as the track title, artist, album and duration, not local file paths. Third-party services can see the user's IP address.

If lyrics are displayed incorrectly, choose **Reload lyrics** in the More menu of the lyrics page.

### Display and seeking

With timed lyrics, click a line to jump to its time when the track supports seeking. This is not available for lyrics without timestamps. Hovering over or dragging the progress bar also previews timed lyrics near the target position.

Credits such as the lyricist and composer, which online lyrics often include at the beginning, are hidden by default. To show them, turn off **Hide song credits** under **Settings > Lyrics > Lyric processing**.

Use **Timing adjustment** to move lyrics earlier or later, replay the current line or restore the original timing. Fonts, sizes, translations, romanization, AMLL / WinUI 3 / Custom motion presets and lyric processing options are under **Settings > Lyrics**.

### Desktop lyrics

Desktop lyrics show the current lyrics in a separate always-on-top window, which can be locked and switched between single-line and multi-line layouts. Turn them on or off from the player bar, the title bar menu or the tray menu. Record shortcuts for showing or hiding and for locking or unlocking under **Desktop lyrics (system-wide)** in **Settings > Shortcuts**; they remain effective while other programs are in front and must include Ctrl, Alt or Win. Alignment, size, colors, background, translation and romanization, and window position are under **Desktop lyrics** in **Settings > Lyrics**. With **Hide while the main window shows lyrics** selected, the desktop window hides whenever the main window already shows lyrics.

## Immersive View

Click **Immersive view** in the player bar to show it across the window. Use Back to return.

The view has two styles. Choose one under **Settings > Immersive view > View style**, or click **Settings** in the top-right corner of the immersive view to switch:

- **Blueprint**: album art, spectrum, stereo field, the full-track waveform and lyrics.
- **Lyrics**: centered on the lyrics, with track information, the queue and history, in two presets, **Split** and **Cover bleed**.

Click **Settings** in the top-right corner of the immersive view to open a panel for switching between Blueprint, Split and Cover bleed and adjusting the layout and background. In Cover bleed, the guide lines can also be dragged directly on screen. Click **Done** or an empty area of the view to keep the changes and close the panel, or click **Cancel** to restore the previous settings.

Choose the background under **Settings > Immersive view > View background**. The options include Mesh gradient, Flowing palette, Glitter and Titanium. Mesh gradient, Glitter and Titanium support **React to music**.

Turn on **Keep the screen on while playing** under **Settings > Immersive view** to stop the display from turning off while the immersive view is open and music is playing.

Press Ctrl+B or click **Browse library** to open the browse panel and browse the library without leaving the immersive view.

The immersive view and the right panel share the current track's lyrics and the online lyrics switch. The appearance of lyrics is set separately for each under **Settings > Lyrics**.

### Coverflow

In the Lyrics style, click the Coverflow key at the top to open Coverflow. Browse with the arrow keys, the mouse wheel or a click, and press Esc to return to the playing track. Click **Settings** for the following options:

- **Style**: **Flat covers**, **Jewel cases (staircase)** or **Jewel cases (shelf)**.
- **Coverflow content**: The queue or albums.

With flat covers, press Enter or click the center cover to play the selected track. With jewel cases, click the selected case or press Enter to open it; the case can be turned over, and the booklet can be taken out and read. Dragging an empty area horizontally moves through the cases.

## Mini Player

Click **Mini player** in the player bar, or open it from the main menu or the tray menu.

- **Expand album cover** switches to the cover layout; **Collapse album cover** returns to the compact layout. In the cover layout, **Collapse controls** leaves only the cover and shows the controls on hover; **Expand controls** restores them.
- **Lyrics and queue** expands the window to show the lyrics, the queue or the play history; switch between them with the three buttons that appear on hover. Collapsing it restores the previous layout. In the queue, drag tracks to reorder them, right-click for more commands, and scroll up to see the tracks already played.
- **Keep on top** keeps the mini player above other windows.
- **Close mini player** returns to the full window.
- Hovering over the player shows the rating next to the track details; online tracks show **Favorite** instead.
- The More menu changes the playback order and output device, sends the current track to a playlist, or stops playback after the current track.
- Under **Settings > Mini player**, choose the layout it opens with, whether it stays on top and whether it glows with the beat. Lyrics size, translations and motion are under **Settings > Lyrics > Mini player lyrics**.

## Artist Biographies

The right panel's **Biography** tab shows artist information. Online biographies are off by default. Enable them under **Settings > Online content**; this is separate from online lyrics. Biographies come from Apple Music by default; switch to Last.fm with **Biography source** in the same place.

If several artists have the same name, confirm the artist when prompted. Use **Change linked artist** to correct a wrong match.

Who receives requests depends on the source:

- **Apple Music**: Apple (iTunes search and Apple Music artist pages) and its image and video servers. Requests include the artist name or artist ID.
- **Last.fm**: MusicBrainz, Last.fm and its image CDN. Requests include the artist name, MusicBrainz ID or image identifier.

Requests never include track titles, album names or local paths. These services can see the user's IP address.

**Use Last.fm when Apple Music has no biography** is off by default. When it is on, the artist name and MusicBrainz ID of artists without an Apple Music biography are also sent to MusicBrainz and Last.fm.

A Last.fm API key is not required to read biographies from web pages. When Last.fm is in use, a key can be entered in the online content settings; if it is left blank, Last.fm web pages are used. Since 1 December 2026, using an API key has required a Last.fm Pro subscription, and Last.fm web pages may refuse requests from the theme.

## Online Music

Online music supports Apple Music, NetEase Cloud Music, QQ Music, Kugou Music and Bilibili. Each platform is a separate module that can be downloaded, updated and uninstalled individually, and requires an internet connection.

### Getting started

Enter keywords in the search box; online results follow the results from the library. The required modules are not included in the installation package. On first use, the message "The online music module is not downloaded" appears with the size and licenses of the module. After confirmation, the module is downloaded from CNB, verified and installed, and can then be reused offline. Modules can also be downloaded from **Online music modules** under **Settings > About**.

Tracks, albums, artists, playlists and music videos can be searched and played directly. The player bar displays the audio quality and offers other levels; the default quality is set under **Settings > Online music**. After a platform is chosen in the source menu, the Tracks category can be filtered by field, and by playable, lossless, hi-res, artist, album and quality. Only the results already loaded are filtered.

### Find on other services

Search results and artist pages can show songs and albums missing from the current service. If another service appears next to an unavailable song, click the row to open the album there or click the play button on the cover to play that version. You can also right-click an online song, album or artist and select **Find on other services**.

When at least two eligible music services are available, **Settings > Online music > Show content from other services** is on by default. Lookups send search terms, song titles, album titles or artist names to the selected services. You can exclude individual services or turn off automatic lookups and use the context menu instead. Bilibili does not participate in these lookups.

### Signing in

Sign in to platform accounts under **Settings > Online music**. Playback then follows the entitlements of the account.

- NetEase Cloud Music, QQ Music, Kugou Music and Bilibili use a QR code scanned with the mobile app of the platform. Kugou Music requires signing in for both search and playback; the other platforms can be searched without signing in.
- Apple Music uses an Apple ID. See Apple Music below.

**Sync plays to this account** is off by default and is available for NetEase Cloud Music, QQ Music and Apple Music. After signing in, turn it on in the account card of the platform.

### Apple Music

Searching and browsing charts, playlists and categories does not require signing in. When Apple Music is selected as the search source, categories are listed below the search box.

Playing songs and music videos and using the official lyrics require a signed-in Apple account with a subscription. Enter the Apple ID and password in **Apple Music account** under **Settings > Online music**, and complete two-factor authentication when prompted. Song quality is available up to Hi-Res (192 kHz).

- Credentials are encrypted with the key of the current Windows account and stored on this computer.
- Signing in occupies one of the 10 authorized device slots of the Apple account. Devices can be viewed and removed in **Devices**; a device in its lock period cannot be removed until the period ends.
- Apple may restrict the account.

Tracks with a Dolby Atmos version can be played as a two-channel mix. Choose **Headphones** or **Speakers** for **Apple Music spatial audio** under **Settings > Online music**. This setting is off by default and applies to newly queued tracks; the mix of the current track is changed in the quality menu on the player bar. If the selected mix is not available for a track, the stereo version is played.

### Other platforms

Under **Other platforms** in **Settings > Online music**, download the lxserver module, then import trusted source scripts (LX-format `.js` files, from a file or a URL). The source menu in the top-right corner of the results page then also lists QQ Music, Kuwo, Kugou or Migu; choose one to search and play its tracks.

- The available platforms depend on the imported sources. These platforms support track search only, and merged search across sources is not available yet.
- If the address returned by a source cannot be opened during playback, the next source is tried automatically. The priority of sources can be changed in the list.
- **Check** and **Check all** show whether each source works on each platform and when it was last checked. If a script fails to load, the reason is shown.
- Sources are provided by third parties and may stop working at any time; a source that has stopped working cannot play tracks. The theme does not include any sources. Import trusted scripts only.

### Favorites

**Favorite** buttons are available in online track tables, the player bar, page headers and menus. After signing in to NetEase Cloud Music, QQ Music or Apple Music, use **Save favorites to** in the account card to choose between the platform account and local favorites.

The source menu on the **Favorites** page in the sidebar switches between local favorites and the favorites in platform accounts. Account favorites from Kugou Music and Bilibili are read-only.

With Apple Music selected, the page displays the library of the account. Songs and albums can be added to the library or removed from it, and loved tracks are marked with a star. Removing a song from the library also removes it from your own playlists and clears its loved state.

### Downloads

Turn on **Downloads** under **Settings > Online music** to add download commands to the context menu of online tracks and to album and playlist pages. Check progress on the **Downloads** page in the sidebar. Downloads are off by default. Supported content includes tracks from NetEase Cloud Music, QQ Music and Kugou Music, audio from Bilibili and stereo tracks from Apple Music. Music videos and tracks from imported sources cannot be downloaded.

- Available quality depends on the service and your account. Apple Music downloads have a limit of 1 GiB per song. If the file is too large, the theme tries a lower quality.
- Set the location, file names and folder structure in the same settings. The theme writes tags and cover art to the files.
- When you play a song online, the theme prefers the downloaded file if it meets the selected quality. The quality badge shows the file’s actual format.
- For songs downloaded in 0.5.0 or 0.5.1 that still have the `ONLINE_SOURCE` tag, open the song page while online to retrieve any credits and analysis the service still provides. There is no need to download the audio again.
- On the **Downloads** page, the context menu of a completed track offers **Upgrade quality** and **Move to Recycle Bin**.

### Privacy and limits

Online music uses third-party interfaces. Requests are sent to the platforms of the installed modules or to the services used by the imported sources, and these services can see the user's IP address. Platform accounts may be restricted, and availability depends on the platform. The origins and licenses of the modules are listed in `THIRD_PARTY_NOTICES.md` in the repository.

The online music service uses the Windows proxy settings by default. Under **Settings > Online music > Network proxy**, the proxy can be turned off or replaced with the address of an HTTP proxy. Accounts and catalogs of NetEase Cloud Music, QQ Music and Kugou Music always connect directly.

### Uninstalling

If online music is not needed, uninstall each module from **Online music modules** under **Settings > About**. Uninstalling deletes the module files, the cache, and the sign-in for that platform or the lxserver connection settings. Online tracks from that platform are removed from the playback queue, and playback stops if one of them is playing. Favorites and imported sources are kept unless **Also delete favorites** or **Also delete imported sources** is selected.

Once all modules are uninstalled, **Favorites** in the sidebar, online results in search, and **Settings > Online music** no longer appear. Online lyrics, biographies and artist images are not affected. To use online music again, download the modules from the same card.

## Online Updates

Open **Settings > About** and choose an update mode:

| Mode | Behavior |
| --- | --- |
| Check manually | The default. No automatic checks; click **Check for updates**, then choose whether to download and install an available version |
| Notify only | Check automatically and notify about new versions, without downloading them |
| Install automatically | Check, download and install new versions in the background |

A downloaded theme update takes effect the next time foobar2000 starts. You can also click **Restart now**. The updater shows download and installation progress. If the update needs several restarts, confirm once to let the updater download each step and restart foobar2000 automatically. Playback is unavailable during this process. Select **Continue later** while checking or downloading to stop automatic restarts and keep downloaded files. Versions 0.5.1 and earlier still use the previous step-by-step process.

To update foo_ui_webview2 separately, select **Restart and install** under **Component update** and confirm. With **Install automatically** selected, the updater downloads and verifies component files in advance. After foobar2000 restarts, keep it open until the new component finishes startup confirmation. The theme does not update foobar2000 itself.

When an installed online music module has a new version, its row under **Online music modules** shows **Update**; the new version takes effect after foobar2000 restarts. With the update mode set to **Install automatically**, new versions are downloaded automatically; with **Notify only**, the message center displays a reminder. Once a new version is downloaded, foobar2000 can also be restarted from the message center. After a check for updates, newly added modules are listed in the same place.

Downloads are checked using signatures and hashes. If a new version fails to confirm startup three times in a row, the next launch tries an available older version. Rollback applies only to startup failures and is not triggered by ordinary interface problems.

Do not share one theme folder between multiple foobar2000 instances. Automatic updates pause when sharing is detected.

### Switch update channels

**Settings > About > Update channel** defaults to **Stable**. Select **Nightly** to try upcoming features. Nightly builds may be less stable. To switch back, select **Stable** in the same place.

Changing channels immediately checks for and prepares the selected version, even in **Check manually** mode. Wait until both the theme and your installed online music modules are ready, then restart foobar2000. Switching back to Stable also restores stable module versions and keeps your sign-ins. If a usable stable version is still on your computer, you can switch back offline.

### Local service

On first launch, the theme downloads the Node runtime and matching local service from CNB as needed, verifies the files and starts the service. You do not need to install Node or npm separately. These required downloads also run in **Check manually** mode. Verified files can be reused offline.

Starting with 0.5.2, the updater tries to prepare the local service and runtime before prompting you to restart. If that fails, the download continues after restart. When upgrading to 0.5.2 from an earlier version, stay online after restarting until the local service is ready. Online music modules are downloaded separately. See [Online Music](#online-music).

## Troubleshooting

### The component version is too old

Install foo_ui_webview2 2.4.0 or later and restart foobar2000. Do not load the theme with an older component.

### A message says panels are not supported

Select `Webview2 UI` as foobar2000's standalone interface. Do not place this theme inside a DUI or CUI panel.

### Switching templates still shows the old page

Check whether the development server is enabled on the component's Developer preferences page. When enabled, its address takes priority over the selected template. Disable it, apply the settings and reload the theme.

### The theme will not start after an update

After three unconfirmed starts, the next launch tries other available versions. If the startup page reports that all versions failed, click **Reset startup counts and retry**.

If the problem persists, extract the complete installation package into a new template folder and select it in the component preferences. Keep the old folder; deleting it does not resolve the problem.

### The theme update in Settings says it cannot update

When the updater is not running, the theme update under **Settings > About** states why:

| Message | Cause | What to do |
| --- | --- | --- |
| The theme was not installed from the complete theme package, so it cannot update. Extract the complete theme package over the template folder | The contents of `fe-*.zip` or `dist` were extracted straight into the template folder or the component folder | Extract the complete installation package into the template folder and restart foobar2000; flat files already in the template folder can stay |
| Requires foo_ui_webview2 X or later (installed: Y). Update the component first | The component is older than the theme requires | Update the component, then restart |
| The theme is not loaded from a template folder, so updates are unavailable | The theme sits in the component folder with the complete package layout, or loads from a development server or a URL | Install it to `<profile>\webview-ui\<template name>\` |
| Startup confirmation failed, so updates are unavailable for now | Startup confirmation hit an error | Click **Retry confirmation** in the message center, or restart foobar2000 |

### The local service is unavailable

The local service uses only the copy of Node that the theme downloads, not one installed on the system, so installing Node yourself does not resolve this problem.

Expand **Diagnostic details** under **Settings > About > Local service**. The details are in Chinese. If they contain `未能启动` or `无法启动` (did not start), `自检超时` (self-check timed out) or `连接超时` (connection timed out), check whether security software blocked the theme's files or processes:

1. In the security software's block history and quarantine, look for `node.exe` and `server.cjs` from the theme folder (`<profile>\webview-ui\<template name>\`), and restore any quarantined files.
2. Add the theme folder to the security software's list of trusted folders.
3. Restart foobar2000.

If the service is still unavailable, submit the runtime log as described in Reporting a Problem, and name the security software in use.

### foobar2000 keeps running after closing the window

Check **Close to tray** under **Settings > General > System tray**. When enabled, closing the window does not exit the player.

### Lyrics are missing or do not highlight word by word

Check that local lyrics can be read. If none are available, enable **Online lyrics** or search manually for another result. Word-by-word highlighting requires word timestamps; line-timed or plain-text lyrics cannot provide the same effect.

### Online music cannot search or play

Check **Online music service** under **Settings > About**:

- **NetEase Cloud Music module** shows **Not downloaded**: go back to online music search and follow the prompt, or download it from **Online music modules** under **Settings > About**. If the download fails, the message says whether the module could not be fetched, does not match its release record, or could not be written to the theme folder.
- The backend is **Not connected** or the service is **Unavailable**: see "The local service is unavailable" above. The library remains available.
- A message says that no enabled source supports the selected platform: import or enable a source script under **Settings > Online music**.
- Individual tracks cannot be played: tracks marked **Unavailable** or **Paid** cannot be played. Tracks from other platforms also depend on the imported sources; click **Check all** in the source list.
- Apple Music reports that the playback license was refused: the limit on authorized devices may have been reached. Remove unused devices in **Devices**.

## Reporting a Problem

Click **Copy** on **Runtime log** under **Settings > About**, and paste the text into the report together with the steps taken and the expected result.

The text includes the theme and component versions, the window size and scale, the color scheme and language, and the most recent failures. It does not contain tracks, paths, tokens or cookies.

The runtime log is kept only in the current page and is lost when the page is closed or reloaded. Copy it before closing the page.

If the theme fails to start, the startup failure page has the same **Copy runtime log** button. If the page cannot start at all (a blank window, or stuck on the startup page), attach `webview_lifecycle.log` and `webview_crash.log` from the foobar2000 profile folder instead.
