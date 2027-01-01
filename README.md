English | [中文](./README.zh-CN.md)

<p align="center">
  <img src=".github/assets/readme-hero-en.jpg" alt="Main window, immersive view and mini player" width="100%" />
</p>

# foo-webview-default-theme

[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)
[![Release](https://img.shields.io/github/v/release/NereaFantasia/foo-webview-default-theme)](https://github.com/NereaFantasia/foo-webview-default-theme/releases)
[![foo_ui_webview2](https://img.shields.io/badge/foo__ui__webview2-2.4.0%2B-informational)](https://github.com/NereaFantasia/foo_ui_webview2)

Default Theme is the default theme for [foo_ui_webview2](https://github.com/NereaFantasia/foo_ui_webview2). It gives foobar2000 a WinUI 3 style interface, built with React 19 and Fluent UI React v9, and reaches the player only through [foo-webview-sdk](https://www.npmjs.com/package/foo-webview-sdk).

- License: AGPL-3.0-only
- Interface languages: English, Simplified Chinese

---

## Features

- Cover colors — the palette follows the album art
- Home — quick entries, local statistics and recommendations, plus personal recommendations and radio from online platforms
- Discover — new songs, new albums, charts and playlists from online platforms
- Artist pages — a header image, top tracks and albums, with biographies from Apple Music or Last.fm
- [Fill in album info](./GUIDE.md#fill-in-album-info) — compare releases, write missing tags to one or more local albums and undo changes
- Song page — lyrics, waveform, loudness and spectrogram
- Filters — a filter pane beside songs, albums and playlists, where each choice narrows the others
- Drag and drop — drag albums, tracks and external files into a playlist or the queue
- Immersive view — a Blueprint style with spectrum, stereo field and waveform in real time, a lyrics-first style with an optional full-bleed cover, Coverflow for browsing jewel cases and taking out the booklet, and an optional Glitter background
- Lyrics — word-by-word highlighting, with translations, and an optional desktop window
- Online music — install and update Apple Music, NetEase Cloud Music, QQ Music, Kugou Music and Bilibili separately. Search results and artist pages can include [songs and albums from other services](./GUIDE.md#find-on-other-services)
- Downloads — save eligible tracks as local files with tags and cover art
- Video — subtitles, chapters, multiple audio streams and quality selection, with support for Bilibili videos and music videos of online tracks
- Autoplaylists — create and edit them from query conditions, with syntax coloring and completion in the query box
- Player bar — four positions: bottom bar, title bar, floating bar and top floating bar, with adjustable size and content
- Mini player — compact, expanded-cover and full-cover layouts, with lyrics, the queue and play history on demand
- Online updates — check for and install new versions in Settings, with automatic rollback when a new version fails to start

---

## Showcase

### Immersive view · Jewel cases

<img src=".github/assets/readme-jewel-en.webp" alt="Browsing jewel cases, opening one and paging through its booklet" width="100%" />

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Cover colors</b><br />
      <img src=".github/assets/readme-colors-en.webp" alt="The palette changes with the album art as tracks change" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>Song page</b><br />
      <img src=".github/assets/readme-song-en.webp" alt="Tags, waveform, loudness and spectrogram on the song page" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Immersive view · Glitter</b><br />
      <img src=".github/assets/readme-immersive.webp" alt="Entering the immersive view; the glitter takes new colors from the album art when the track changes" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>Filters</b><br />
      <img src=".github/assets/readme-filter-en.webp" alt="Filtering albums by genre and album artist" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Album tracks</b><br />
      <img src=".github/assets/readme-dropdown-en.webp" alt="Selecting a cover opens its track list within the album wall" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>Drag and drop</b><br />
      <img src=".github/assets/readme-drag-en.webp" alt="Dragging albums into a playlist and the queue" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Top floating bar</b><br />
      <img src=".github/assets/readme-overhead-en.webp" alt="The bar lights up with the beat and expands on hover into a card that shows the next track" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>Mini player</b><br />
      <img src=".github/assets/readme-mini.webp" alt="The mini player switching between compact, expanded-cover and full-cover layouts" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Artist · Michael Jackson</b><br />
      <video src="https://github.com/user-attachments/assets/e22903f1-e4b7-4522-bc5a-1a0c80e397d0" width="100%"></video>
    </td>
    <td width="50%" valign="top">
      <b>Video</b><br />
      <video src="https://github.com/user-attachments/assets/6b87fd69-5a04-46c3-9b26-49c7c2687de0" width="100%"></video>
    </td>
  </tr>
</table>

---

## Installation

Requires foo_ui_webview2 2.4.0 or later, running as the standalone window (`Webview2 UI` as the default user interface). The theme does not support running in DUI or CUI panels.

**With the installer (recommended)**

1. Download `foo-webview-default-theme-setup-<version>.exe` from [Releases](https://github.com/NereaFantasia/foo-webview-default-theme/releases) or the [CNB mirror](https://cnb.cool/foo-ui-webview2/default-theme/-/releases) and run it. Choose the foobar2000 folder; the installer adds the component and the theme without changing foobar2000's configuration.
2. Start foobar2000 and, when it asks which user interface module to use, select Webview2 UI.

The installer is unsigned, so Windows SmartScreen asks for confirmation; select More info, then Run anyway. The installer requires x64 Windows and foobar2000 2.0 or later, and supports both 32-bit and 64-bit foobar2000.

**Manually**

1. Download `foo-webview-default-theme-<version>.zip` from [Releases](https://github.com/NereaFantasia/foo-webview-default-theme/releases) or the [CNB mirror](https://cnb.cool/foo-ui-webview2/default-theme/-/releases).
2. Extract it to `<profile>\webview-ui\<template>\` so that `index.html` sits directly in that folder.
3. Select the template on the foo_ui_webview2 preferences page and apply the settings.

When updating from an earlier version, update the component first, then the theme.

See the [user guide](./GUIDE.md) for setup and everyday use.

> The [CNB repository](https://cnb.cool/foo-ui-webview2/default-theme) is for distribution only: it holds the release packages and the manifest that online updates read. It contains no source code; source, issues and pull requests are here on GitHub.

## Online updates

Choose an update channel and mode under **Settings > About**. The defaults are **Stable** and **Check manually**. To try upcoming features, choose [Nightly](./GUIDE.md#switch-update-channels). Nightly builds may be unstable. You can switch back to Stable in the same place.

| Mode | Behavior |
|----|------|
| Check manually | No automatic checks |
| Notify only | Notifies when a new version is available; installation requires confirmation |
| Install automatically | Downloads and installs new versions in the background |

A new version takes effect the next time foobar2000 starts. If an update requires multiple restarts, the theme continues downloading and restarts foobar2000 automatically after you confirm the first restart. You can also install component updates separately under **Settings > About > Component update**. The theme does not update foobar2000 itself.

The updater verifies the manifest signature and the hash of each download. If a new version fails to confirm startup three times in a row, the loader tries an available older version.

Online music modules are updated separately, independently of theme releases. A new module version takes effect after foobar2000 restarts.

If no version can start, click **Reset startup counts and retry** on the loading page. If the problem persists, extract the full package into a new folder and select that folder in the preferences.

## Reporting Problems

Copy the **Runtime log** under **Settings > About** and paste it into the report. See the [user guide](GUIDE.md#reporting-a-problem) for details.

---

## Building from Source

> This section is for developers of the theme. To use the theme, install the release package as described in Installation above.

### Requirements

- Node.js 24, npm 11
- Microsoft Edge (browser tests)

### Commands

```powershell
npm ci
npm run dev        # Dev server on port 5190
npm run build      # Output in dist/
npm test           # Unit tests (Vitest)
npm run test:e2e   # Browser tests (Playwright)
```

To work against the live player, turn on **Use development server** on the Developer page of the foo_ui_webview2 preferences and enter `http://127.0.0.1:5190`.

`vendor/applemusic-like-lyrics-core.tgz` is the lyrics core built from a pinned upstream commit; the commit, checksum and build steps are recorded in `vendor/applemusic-like-lyrics-core.json`.

The source of the Apple Music module is in `sources/apple/` and builds on Windows only. The first build downloads the Go toolchain and dependencies, so it needs an internet connection. This command writes the module's zip and descriptor to `release/modules/`:

```powershell
node sources/build-package.mjs apple --out release/modules
```

### Tech Stack

| Layer | Technology |
|----|------|
| UI | React 19, Fluent UI React v9 |
| State | Jotai |
| Build | Vite 8, TypeScript 5.9 |
| Lyrics | Apple Music-like Lyrics |
| Cover colors | Material Color Utilities |
| Host bridge | foo-webview-sdk |
| Tests | Vitest, Playwright |

### Project Structure

```
foo-webview-default-theme/
├── src/
│   ├── boot/               # Loading page: version selection, startup check, rollback
│   ├── app/                # Service wiring, page table, providers
│   ├── shell/              # Window shell: title bar, sidebar, player bar, right card
│   ├── library/            # Library places: home, albums, artists, genres, songs, folders, favorites, online music, search
│   ├── playlist/           # Playlists
│   ├── immersive/          # Immersive view
│   ├── video/              # Video playback
│   ├── settings/           # Settings pages
│   ├── update/             # Online updater
│   ├── playback/ track/ table/ covers/ nav/ lyrics/                  # Shared domain modules
│   └── host/ server/ i18n/ theme/ motion/ styles/ kit/ diagnostics/  # Foundation
├── backend/                # Local service: online music, library and lyrics caches, updates
├── public/                 # Static assets
├── tests/
│   ├── unit/               # Unit tests (Vitest), mirroring src/
│   ├── e2e/                # Browser tests (Playwright)
│   └── fixtures/           # Host test doubles
├── scripts/release/        # Release packages, manifests and signing
├── vendor/                 # Lyrics core package
├── vite.config.ts          # App build
└── vite.boot.config.ts     # Loading page build
```

---

## License

This theme is licensed under the **GNU Affero General Public License v3.0 only** (AGPL-3.0-only); see [LICENSE](LICENSE) for the full terms.

Third-party code keeps its own license; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## Acknowledgements

- [foobar2000](https://www.foobar2000.org/)
- [foo_ui_webview2](https://github.com/NereaFantasia/foo_ui_webview2)
- [Fluent UI React](https://github.com/microsoft/fluentui)
- [three.js](https://threejs.org/)
- [Apple Music-like Lyrics](https://github.com/amll-dev/applemusic-like-lyrics)
- [Material Color Utilities](https://github.com/material-foundation/material-color-utilities)
- [OpenCC](https://github.com/BYVoid/OpenCC)
- [Lyricify Lyrics Helper](https://github.com/WXRIW/Lyricify-Lyrics-Helper)
- [foobox](https://github.com/dream7180) — the volume curve

Album covers, track titles and lyrics shown in the screenshots belong to their respective owners. foobar2000 belongs to its author.
