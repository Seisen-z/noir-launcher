# Third-party services and software

Noir uses Hydra Launcher?s game catalogue API. The request schema was verified against the upstream client and a live response on 2026-12-04:

- https://github.com/hydralauncher/hydra/blob/main/src/renderer/src/pages/catalogue/catalogue.tsx
- https://github.com/hydralauncher/hydra/blob/main/src/main/events/catalogue/get-game-assets.ts
- POST https://api.hydralauncher.gg/catalogue/search

Hydra is a separate project, not affiliated with Noir. Game names and artwork belong to their respective owners. Noir?s interface and Rust backend are a separate implementation. Hydra?s MIT license is retained in `licenses/Hydra-MIT.txt` for reference.

Tauri, React, Supabase JS, and Rust dependency licenses remain governed by their respective packages and Cargo/npm lockfiles.

## Download/extraction engines

- aria2 1.37.0, standalone process controlled over authenticated localhost JSON-RPC. Official binary: https://github.com/aria2/aria2/releases/tag/release-1.37.0 . Source and license: https://github.com/aria2/aria2/tree/release-1.37.0 (GPL-2.0).
- 7-Zip 26.06, extracted from the official upstream installer. Its License.txt is retained with the engine. Upstream source/releases: https://github.com/ip7z/7zip .
- REA 7.0.0 was used for local static application/preload analysis; it is a development tool and is not bundled in Noir.

Verified source-selection protocol:
- POST /download-sources with the exact source URL.
- GET /games/{shop}/{objectId}/download-sources with enabled downloadSourceIds[].
- Upstream implementation: https://github.com/hydralauncher/hydra/blob/main/src/renderer/src/context/game-details/game-details.context.tsx

Source names, game names, and artwork remain owned by their respective publishers/providers. Noir is a separate project and uses its own Supabase account system.

## Steam and Epic integrations

Noir adapts the Steam Store owned-game protobuf protocol and Epic authorization-code flow from Hydra (MIT; retained in licenses/Hydra-MIT.txt). Account windows and library imports are implemented in Rust/Tauri. It uses its own browser profiles and does not read Hydra credentials or call Hydra profile OAuth endpoints.

- Steam protocol references: https://github.com/hydralauncher/hydra/blob/main/src/main/services/steam-integration/steam-web-api.ts and steam-store-session-config.ts in that directory.
- Epic auth reference: https://github.com/hydralauncher/hydra/blob/main/src/main/services/epic/auth-protocol.ts
- Legendary 0.21.1 (Lowlife), unmodified standalone binary copied from the installed Hydra resource bundle, GPL-3.0. License is bundled beside legendary.exe. Upstream source: https://github.com/derrod/legendary/tree/0.21.1 . Legendary runs as a separate process with an isolated Noir configuration directory.
- Official Epic client URI protocol: https://dev.epicgames.com/docs/epic-games-store/protocol-activation

Steam and Epic game installation/launch are delegated to their official registered Windows clients. Noir does not implement Hydra's managed Legendary download/launch/achievement orchestration. Personal authenticated end-to-end testing is still required. Store credentials are local to this PC; Epic user.json is decrypted temporarily during a Legendary operation, sealed with Windows DPAPI afterward, and removed from the runtime directory. Steam/Epic WebView cookies use separate per-Noir-account browser profiles. No store password is collected by Noir.

Automatic Windows executable matching uses Hydra's public GET /catalogue/steam/executables index. The upstream client protocol is documented in https://github.com/hydralauncher/hydra/blob/main/src/main/services/game-executables.ts .

## Save-location mappings

Noir includes a generated Windows file-location dataset from the Ludusavi manifest, licensed under MIT. The upstream license is retained in `licenses/Ludusavi-manifest-MIT.txt`.

- Dataset and source: https://github.com/mtkennerly/ludusavi-manifest
- Upstream manifest: https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/master/data/manifest.yaml

Noir implements its own Rust file scanning, portable archives, recovery, and Supabase synchronization. It does not bundle the Ludusavi executable. The installed Ludusavi tool was used only during development to convert the initial dataset; runtime mapping updates parse upstream YAML directly. Registry rules are recorded as warnings and are not backed up.
