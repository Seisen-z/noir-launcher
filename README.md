<p align="center">
  <img src="branding/noir-logo.svg" alt="Noir" width="72">
</p>

<h1 align="center">Noir</h1>

<p align="center">
  A dark, fast Windows game launcher with a download manager, playtime stats, achievements and private cloud saves.
</p>

---

## What is Noir?

Noir is a desktop app for managing your PC games in one place. Browse a catalogue, download and install games, keep a library with real playtime, and back up your save files to your own private cloud so they follow you to a new PC.

It is built with Tauri 2 (Rust) and React, so it is small, starts quickly and uses little memory. Downloads run through an embedded aria2 engine.

## App tour

![Noir Home with its featured game and popular games](docs/screenshots/home.png)

### Browse and explore

| Catalogue | Game details |
| --- | --- |
| [![Browse games with search, sorting and filters](docs/screenshots/catalogue.png)](docs/screenshots/catalogue.png) | [![Game artwork, release information and personal progress](docs/screenshots/game-details.png)](docs/screenshots/game-details.png) |
| Find games using search, filters and sorting. | Open a game's page for its artwork, information, download options and progress. |

### Manage your games

| Library | Downloads |
| --- | --- |
| [![Noir Library before adding games](docs/screenshots/library.png)](docs/screenshots/library.png) | [![Noir Downloads with no transfers queued](docs/screenshots/downloads.png)](docs/screenshots/downloads.png) |
| Keep your collection together and launch installed games. | Manage transfers and completed history. Shown with no downloads queued. |

### Keep your setup and progress

| Cloud saves | Settings |
| --- | --- |
| [![Noir Cloud saves sign-in page](docs/screenshots/cloud-saves.png)](docs/screenshots/cloud-saves.png) | [![Noir General settings](docs/screenshots/settings.png)](docs/screenshots/settings.png) |
| Sign in to access your private game-save backups. | Configure downloads, content preferences, notifications, integrations and sync. |

Screenshots show the signed-out interface with public catalogue artwork. Library, downloads and cloud views show their initial states; no personal accounts, test transfers or private saves are included. Click a screenshot to view it at full size. Game artwork belongs to its respective owners.

## Features

### Home and Catalogue
Featured and popular games, search, filters, and Modern / Classics (console) browsing. Each game has its own page with artwork, description, release info, download options and your personal progress.

### Download manager
- BitTorrent and HTTP downloads with pause, resume, retry and cancel
- Live speed chart, ETA, upload speed and seeder counts
- Shared speed limit, network-adapter binding and seeding controls
- Free-space check before and during transfers
- A compact status strip on every page while something is downloading
- Finished history you can search and clear without touching your games

### Automatic preparation
When a download finishes, Noir extracts archives (multipart and password-protected), finds the game executable and can run recognised installers silently. Anything ambiguous is left for you to confirm.

### Library
Favourites, custom local games, one-click Play, and playtime tracked per session. Game pages stay browsable while a game is running.

### Achievements
Names, descriptions, icons and rarity for each game, with unlocks read from the files the game writes on your PC.

### Cloud saves
- Private, versioned, checksummed save backups per game
- Automatic backup every five minutes while you play, and again when the game exits
- Save locations detected automatically, with manual overrides
- Conflict prompt when local and cloud progress differ
- The newest two versions per game are kept; restoring an old version makes it the latest
- Restores are validated first, and your previous files are kept locally

### Steam and Epic Games
Sign in to import your owned library and see your Steam playtime. Install and Play hand off to the official client.

### Accounts and sync
Email sign-in with sessions protected by Windows DPAPI. Your library, favourites and preferences sync across PCs, while paths and download settings stay local to each machine.

### Notifications and feedback
In-app toasts, optional Windows notifications and sounds for completed downloads, games ready to play and new releases from your sources.

### Auto-update
Noir checks for new versions, downloads them in the background, verifies the signature and asks you to restart.

## Not included
Friends and chat, overlays, screenshot capture, emulation and premium tiers.

## Credits
Third-party components and licences are listed in [THIRD_PARTY.md](THIRD_PARTY.md). Noir's layout is inspired by [Hydra Launcher](https://github.com/hydralauncher/hydra).
