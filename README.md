# Noir 1.0.0

Personal Windows game launcher: Rust + Tauri 2 + React/TypeScript, with accounts and private cloud saves.

## Install and updates

Download `Noir_x.y.z_x64-setup.exe` from the [latest release](https://github.com/Seisen-z/noir-launcher/releases/latest) and run it. Noir checks GitHub for new releases at launch (and every few hours), downloads them in the background, verifies the signature, and asks you to restart. Settings > General has a "Check for updates" button and an automatic-download switch.

## Build from source

```
npm ci
copy .env.example .env   # fill in your own Supabase URL and anon key
npm run tauri dev
```

Releases are built by GitHub Actions when a `v*` tag is pushed. The workflow needs these repository secrets: `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has one), `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

## Game downloads and installation

Noir now includes the source/release selection flow requested in the Hydra references:

1. Browse Home or search the Catalogue and open a game. Use Modern / Classics to browse console entries, including Redump matches.
2. Choose Download, filter releases by source, then select a release.
3. Choose an available BitTorrent or HTTP mirror and a destination folder.
4. Monitor Downloads; pause, resume, retry, cancel, or open its folder.
5. Automatic preparation extracts supported archives and detects ready-to-play games.
6. With automatic installers enabled, recognized Inno Setup programs run with silent/no-restart flags. Other installers open their wizard. Approve ordinary Windows administrator prompts when required and keep Noir open.
7. Successful setup and an unambiguous game executable connect the game to the correct Library. Interrupted or ambiguous setup requires attention; existing downloads keep their original preparation choice.

## Steam and Epic Games

Settings > Integrations includes Steam and Epic Games only. Sign into Noir first so connections and imported games belong to that Noir account.

- Steam opens its own sign-in page in an isolated WebView profile. After successful sign-in, Noir reads the owned library using the same authenticated Store protobuf endpoint used by Hydra. It imports complete responses only, displays Steam playtime separately, and supports filtered browsing and adding games to Noir.
- Epic opens its own sign-in page and captures the one-time authorization code. Legendary 0.21.1 authenticates and reads the owned library. If the embedded login page cannot complete a provider login or CAPTCHA, use Browser sign-in alternative and paste Epic's authorizationCode response.
- Install and Play hand off to the official Steam or Epic Games Windows client. That client must be installed and signed into the appropriate store account. These actions do not start an aria2 source download. Legendary-managed Epic installation, Steam Family Sharing, store achievements, and store playtime reconciliation are not implemented.
- To measure Noir sessions, connect the actual installed game executable in Library and launch it there. Imported Steam historical playtime is displayed in Integrations and is not added to Noir session totals.
- Disconnect removes the local store connection and browser profile while retaining games already added to Noir. Epic tokens use Windows DPAPI at rest and are decrypted temporarily for Legendary. Store credentials are not uploaded to Supabase. Store identity verification occurs directly with the provider; no Hydra account is used.

Automated tests cover protocol validation, account isolation, encrypted credential cleanup, and native UI/import behavior with synthetic store snapshots. Successful personal Steam/Epic sign-in, importing your real owned library, and launching your real installed games still require an interactive account test.

## Library and cloud

Account-scoped library, favorites, custom games, playtime, and preferences remain available. User sessions are protected with Windows DPAPI; passwords and service-role keys are not stored. Each PC keeps its own executable, save-folder, source configuration, and download paths. Library metadata uses last-write-wins timestamps; session IDs merge with the maximum recorded duration, avoiding double counting.

Cloud snapshots contain the actual game save files. Noir detects Windows file-based save locations using the MIT-licensed Ludusavi manifest, matched by store game ID or an unambiguous exact normalized title. Cloud > Save locations shows detected files, allows mapping updates, and provides manual overrides for up to eight dedicated save folders. Device-specific paths stay on this PC; archives use portable locations so a different Windows username or installation drive can be restored.

Automatic cloud sync is enabled by default per game on this PC. Launch the connected game executable from Noir: it checks cloud progress before play and creates a backup every five minutes during play, then backs up changed files after the process exits. The newest two versions are retained per game (free Supabase storage is 1 GB); older versions are removed after a new backup commits. Keep Noir open for immediate exit backups. Interrupted sessions remain pending and retry after sign-in, restart, or reconnecting. Normal inspection and restores refuse to run while the connected executable is running. Read-only periodic backups also detect connected games launched outside Noir. They verify save contents before and after packing; files that change or cannot be read defer the backup until the next interval or game exit. Backups capture files already written to disk, not unsaved in-memory progress. A launcher that spawns another process is not a substitute for connecting the actual game executable.

When both local and cloud progress changed, Noir asks whether to keep local saves or use cloud saves. Connection failures allow retry or explicit offline play; pending progress is retained for later synchronization. Snapshots are private, versioned archives with SHA-256 checksums. Concurrent uploads check the cloud head atomically so a stale client cannot silently overwrite a newer version. Manual backup and version restore remain available; restoring an older version publishes that selection as the latest version.

To reuse progress after deleting a game, keep its Noir library entry and cloud snapshots. Reinstall it, connect its new executable to the same game entry, and sign into the same Noir account. If no local save files exist, Noir restores the latest cloud version before play. If local progress already exists, it may ask for a choice. Deleting local game files or download-history records does not delete cloud snapshots.

Restore validates the complete archive before changing managed files and keeps the previous files under Noir's local `save-recovery` folder. It does not erase unrelated files in the destination. Limits: 64 MiB compressed, 256 MiB expanded including archive metadata, 20,000 files. Registry saves, unsupported mapping tokens, and files reached through junctions/symlinks are not supported; some games need manual save locations. Automatic detection does not guarantee every game or edition is covered. Playtime follows the launched process while Noir is open, measured in five-second ticks.

### Supabase setup

The account/cloud migration has been applied to the configured project, with RLS-protected tables and a private save bucket. The ignored local `.env` contains the project URL and public anon key. For another project, run `supabase/migrations/001_panther.sql`, then `supabase/migrations/002_automatic_cloud.sql` `supabase/migrations/003_five_save_versions.sql` and `supabase/migrations/004_two_save_versions.sql` in your Supabase SQL Editor, then sign up, open Supabase's confirmation email, and follow its link while Noir remains open. Cloud tables and the private `panther-saves` bucket use row-level security. Do not place a service-role key in frontend configuration.

## Develop and verify

```powershell
cd E:\Apps\Noir
npm.cmd install
npm.cmd run tauri dev
```

```powershell
npm.cmd run build
npm.cmd test
npm.cmd run test:ui
npm.cmd run test:native
```

`test:ui` uses headless Chrome, live Hydra responses, and a substituted native bridge for UI checks. `test:native` builds an isolated QA app, runs real Rust/WebView commands, checks a small fixture process, and verifies local HTTP and BitTorrent transfers, restart/resume, extraction, and explicit installer launch. It rebuilds the normal app afterward so the distributed executable never retains its local QA debugging port. Set `PANTHER_QA_SKIP_NETWORK=1` to run local fixture checks separately when external services are unreachable; this does not count as live API verification.

REA analysis output, screenshots, test reports, and the immutable pre-change source backup are retained in `verification/`. The obfuscated main bundle hit REA's per-source timeout; the preload bridge analysis completed. The API protocol was additionally checked against Hydra's public source and successful live requests.

For an optimized Windows installer, run `npm.cmd run tauri build`; the first build may need to download Windows packaging tools. This local release is a portable build.

## Email confirmation

Noir uses Supabase's default confirmation email. New signup and resend requests include a private loopback callback for this running app, so the email link no longer returns to an unused localhost:3000 page. Supabase's allowed redirect URLs must include `http://127.0.0.1:*/panther-auth/*`; configure it with `python supabase/configure-email-redirect.py` using the server-only management token in the ignored `.env`.

The local callback listens only on 127.0.0.1, uses a random port and attempt identifier, accepts same-origin requests, and expires after 15 minutes. Noir checks the returned session against Supabase and the email awaiting confirmation before persisting it with Windows DPAPI. Confirmation checks remain enabled; no SMTP provider or email template customization is used.

After confirming on another device, after closing Noir, or using an older email, choose I've confirmed my email in the waiting screen or sign in normally. Request a new confirmation email to receive the corrected callback. Supabase's default email delivery limits and recipient restrictions still apply.

## Download and display settings

Settings > General controls download and game folders. Settings > Downloads provides a shared Mbps limit, active IPv4 adapter selection, seeding, automatic preparation/installation, speed units, archive cleanup, desktop shortcuts, and manual/URL tracker lists. Adapter changes pause transfers; resume to apply the new binding. Transfers pause when the selected address disappears. IPv4 DHT binds that address; IPv6 and local discovery are disabled with an explicit adapter. This is application socket binding, not a system VPN firewall.

Preparation runs after transfer completion even while seeding or while Downloads is closed. It supports a primary archive, source passwords, multipart peers and two extraction levels. Archive cleanup is opt-in, confined to successfully extracted archives, and deferred until seeding stops. Setup execution follows the per-download setting; historical jobs do not acquire permission automatically. Unknown setup formats may require wizard interaction. Restarted or interrupted setup is never automatically relaunched. Controlled installer fixtures verify unattended flags and detection; actual repack installers and elevated UAC flow have not been tested.

Game detection excludes setup/uninstall/redistributable programs and can consult Hydra's public Steam executable catalogue. Existing save paths, launch arguments and deletion choices are preserved. Desktop shortcuts launch games directly; launch from Noir to record its playtime.

Notifications support completion, ready/setup attention and newly indexed source releases, plus a test, in-app sound volume and Windows desktop delivery. Content preferences include trailers, mature-page warnings, new download badges, remembered filters, library badges and animated artwork. Account display/notification preferences synchronize through existing Supabase preferences; device paths and transfer settings stay local.

Friends/chat, achievement tracking/overlays, souvenirs, screenshot capture, emulation and Hydra premium features are not included. No controls are presented for these unsupported services.

## App feedback and background downloads

App-wide information, success, warning and error messages use a shared, dismissible toast stack in the bottom-right corner. Duplicate messages are combined; hovering or focusing a toast pauses dismissal. Form validation and persistent job/source failures also remain beside the affected fields. Notification actions open the relevant page when available. Windows desktop notifications remain optional.

Download telemetry is shared across pages and refreshed every two seconds without overlapping requests. Downloads shows aggregate download/upload speeds, active transfers, connections and a real recent-speed chart; jobs show progress, bytes, ETA, upload speed and torrent seeder counts. A compact bottom strip stays visible on other pages while transfers, seeding or preparation are active (or a download is paused), with pause/resume and a shortcut to Downloads. It moves toast notifications above itself. Telemetry comes from aria2; it does not estimate a speed when the engine reports none.

## Download history

Downloads separates active work from finished history. Cards use the stored game artwork; older Steam downloads fall back to the official Steam header image. Detailed paths and manual setup tools are under Details. History shows eight entries initially, with search and Show more history for older records.

Use the trash button on a finished entry or Clear finished history to remove download records. This keeps downloaded files, installed games, cloud saves and library entries. Active, paused, queued and seeding transfers cannot be removed from history; finish or cancel them first. Extraction and installation must finish before their entry can be removed. Canceled partial downloads can be removed once their transfer has stopped.

Automatic-cloud verification uses disposable Supabase accounts and isolated harmless game fixtures: `PANTHER_QA_SCOPE=cloud npm run test:native`. It exercises real private Storage uploads/downloads, reinstall restore, conflicting progress, concurrent commits, running-game guards, automatic launch/exit synchronization, and an interrupted commit response. It never reads or changes your real game saves.

## Opening and playing games

Click a game's name or artwork in the sidebar, Library, or Downloads to open its game page. Separate Play controls launch the connected executable; running games remain browsable while duplicate Play actions are disabled. Back returns to the page you opened the game from. Custom local games open a local detail page without making unsupported catalogue requests.

Download is available from catalogue/game pages without adding the game to your library first. After a download starts, signed-in games are added automatically so installation can connect the executable and track progress. Download cards also open game pages for games not yet in the current library. Ready downloads retain their separate Play control.

`node tests/ui-navigation.mjs` checks navigation, keyboard activation, independent Play actions, running-game states, custom game pages, and downloads before library addition using substituted commands only. It does not launch or download actual games.

The two-version retention limit applies to manual, periodic, and exit backups. Old metadata is pruned transactionally per account/game, and its private archive is deleted through Supabase Storage only after commit. A durable owner-scoped cleanup queue retries failed deletes after reconnect or on the next upload. Five-minute backups upload only when the saved files differ from the newest cloud version. Keep Noir open and signed in for timed backups; missing or actively changing save files cannot produce a new valid version.

## Achievement details

Achievement names, descriptions, icons and rarity come from Noir's own Supabase project, so no Steam login or key is needed on a player's PC. Apply `supabase/migrations/005_achievement_schema.sql` and deploy `supabase/functions/achievement-schema` (with a `STEAM_WEB_API_KEY` server secret) using `python supabase/apply-achievement-schema.py`; the key is read from the ignored `.env`, never bundled into the app. Only signed-in Noir accounts may call the function, and clients can read but not write the shared `panther_achievement_schema` table. Which achievements you have unlocked still comes from files the game writes on this PC (see `src-tauri/src/stats.rs`).

## Download reliability

Noir uses sparse (`trunc`) file allocation on Windows so a large torrent does not stall the engine while filling unwritten file regions with zeros. Peer handshakes allow encrypted and legacy peers; torrent metadata is cached for subsequent resumes. Existing sessions acquire these options when resumed. Download limits and explicit network-adapter binding still apply.

A stopped or unresponsive engine is recovered using the saved session and existing partial files. Transfers that were active resume after recovery; deliberately paused jobs remain paused. Failed status requests produce a visible error instead of presenting stale progress as a healthy zero-speed transfer. Magnets switch to their payload job before displaying payload statistics. The UI distinguishes fetching metadata, finding peers, and waiting for peers.

Free-space checks account for file blocks already allocated on disk and keep a 256 MiB reserve. A transfer that cannot fit pauses with a disk-space explanation; free space or choose a drive with enough room before resuming. Archive extraction and installation need additional space beyond the downloaded archive. Moving an existing partial download to another drive requires updating its saved location, not just changing the default folder for new downloads.

Native transfer tests deliberately suspend and terminate only the isolated QA engine, verify automatic recovery and byte integrity, and check that paused jobs stay paused. `verification/transfers-result.json` records the latest completed run.

Run the focused transfer/recovery checks with `$env:PANTHER_QA_SCOPE="transfers"; npm.cmd run test:native` in PowerShell. The broader smoke suite currently has an unrelated installer-card UI selector failure.
