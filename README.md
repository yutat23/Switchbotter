# Switchbotter

[日本語](README.ja.md)

A desktop app for controlling your SwitchBot devices from your computer (Windows / macOS).
Built with Tauri v2, React and TypeScript on top of the official SwitchBot API v1.1.

![Main window](docs/screenshots/en/main.png)

| Dark mode | Quick panel (tray) |
| --- | --- |
| <img src="docs/screenshots/en/main-dark.png" alt="Dark mode" width="560"> | <img src="docs/screenshots/en/panel.png" alt="Quick panel" width="220"> |

<details>
<summary>List view</summary>

![List view](docs/screenshots/en/main-list.png)

</details>

<details>
<summary>Settings</summary>

![Settings](docs/screenshots/en/settings.png)

</details>

<sub>Screenshots show demo data.</sub>

## Download

Get the latest installer from [Releases](https://github.com/yutat23/Switchbotter/releases/latest).

| OS | File |
| --- | --- |
| Windows 10 / 11 | `Switchbotter_<version>_x64-setup.exe` (or the `.msi`) |
| macOS 10.15+ (Apple Silicon / Intel) | `Switchbotter_<version>_universal.dmg` |

Once installed, the app updates itself (see [Auto-update](#auto-update)).

> The builds are not code-signed yet, so the OS warns you on first launch.
> - **Windows**: if SmartScreen appears, click "More info" → "Run anyway".
> - **macOS**: if the app "is damaged" or "cannot be opened", move it to Applications and run
>   `xattr -dr com.apple.quarantine /Applications/Switchbotter.app` in Terminal.

## Features

- **Setup**: Connect by entering your token and secret. Credentials are stored in the OS credential store.
- **Home** shows status summaries, scenes and favorites first. Each device appears once. Select a summary or a sidebar category to see all its devices, including favorites.
- **Grid and list views** can be switched from the toolbar. Click a section heading on Home to collapse it. The app remembers both settings.
- **Powered on** lists physical devices with an on/off control that report power on. IR remotes are excluded.
- **Needs attention** collects low batteries (20% or less), unlocked or jammed locks, open doors, sensor alerts and failed status requests. Retry a failed request directly on its tile.
- **Controls**: On/off, brightness, curtain open/close and position, lock/unlock (unlock requires a second press), robot vacuums, radiator thermostats (on/off, mode, target temperature in manual mode).
- **IR remotes**: Air conditioners (temperature, mode, fan speed), TVs, lights and DIY remotes (send by button name).
- **Scenes**: Run scenes created in the SwitchBot app.
- **Auto-refresh**: Off / 1 / 5 / 15 / 30 minutes. No API calls are made while the window is hidden, unless background climate recording is on.
- **Climate history**: Click the reading on a thermometer or radiator thermostat to see temperature, humidity and CO₂ over 24 hours, 7 days or 30 days, with min / average / max. Readings are recorded about every 10 minutes while the app is fetching status, and kept only on your PC for 90 days. To keep recording while the window is hidden, turn on "Record climate in background" in Settings (off by default).
- **Reordering**: Drag and drop tiles and scenes; the order is saved.
- **Favorites** can be added or removed with the star on each tile. The app fetches their status first, including members of favorite groups. Right-click a device to hide it and restore it in Settings.
- **Quick panel**: Left-click the tray icon (menu bar on macOS) to control favorites and scenes. Right-click opens the menu.
- **Runs in the background**: Closing the window keeps the app in the tray. Supports launch at login and prevents multiple instances.
- **Keyboard shortcuts**:
  - `Ctrl + Alt + S` (`⌘ ⌥ S` on macOS): show / hide the window from any app
  - `Ctrl + R`: refresh all
  - `Ctrl + F` searches the current view by name, type or category, including collapsed sections on Home.
  - `Ctrl + ,`: settings
- **Look & feel**: macOS-style design with translucent window effects (Mica on Windows 11, vibrancy on macOS) and dark mode.
- **Window buttons**: Choose from Original (default), macOS, Graphite, Windows and GNOME styles on Windows / Linux. macOS uses the native buttons.
- Remembers the window position and size.
- **Auto-update**: Checks for new versions at launch and every 6 hours, then downloads, verifies and installs them in the background. You can also check manually or turn it off in Settings.
- **Languages**: 日本語 / English / 简体中文 / 繁體中文 / 한국어 / Deutsch / Français. Follows the OS language by default and can be changed in Settings.

## Requirements

- Node.js 18 or later
- Rust (stable)
- Windows: WebView2 (included in Windows 11) and Visual Studio C++ Build Tools
- macOS: Xcode Command Line Tools
- A SwitchBot Hub (required to control BLE devices such as Bot and Curtain via the cloud)

## Development

```bash
npm install
npm run tauri dev     # run the app with hot reload
npm run tauri build   # build installers (src-tauri/target/release/bundle/)
```

Opening the Vite dev server (http://localhost:1420, started by `npm run dev`) in a regular browser shows the UI with **demo data** (`src/mock.ts`).

### Updating screenshots

```bash
npm run screenshots   # Windows only (PowerShell 7 + Edge or Chrome)
```

`scripts/screenshots.ps1` builds the app, serves it with `vite preview`, captures the demo UI in English and Japanese with a headless browser, adds the window frame and writes the images to `docs/screenshots/`.

### Releasing

1. Bump the version. This updates `package.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, then creates a commit and a `v<version>` tag:
   ```bash
   npm version patch    # or minor / major / 1.2.3
   ```
2. Push the commit and the tag:
   ```bash
   git push --follow-tags
   ```
3. [`.github/workflows/release.yml`](.github/workflows/release.yml) builds the Windows and macOS (universal) installers and automatically publishes the release once both builds succeed. Installed apps pick up the update from that point.

#### Auto-update

- The app reads `latest.json` from the latest published release (`plugins.updater.endpoints` in `tauri.conf.json`) and only installs updates signed with the matching key.
- The workflow needs these repository secrets:
  - `TAURI_SIGNING_PRIVATE_KEY`: the private key
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password
- Create a key pair with `npx tauri signer generate -w ~/.tauri/switchbotter.key` and put the public key in `plugins.updater.pubkey`.
- Keep the private key safe. If you lose it, installed apps can no longer be updated automatically.
- Release assets must be publicly downloadable, so the repository (or wherever the releases are hosted) must be public.
- To try the update UI in the browser demo, open `http://localhost:1420/?update`.

## Getting your token and secret

1. In the SwitchBot app on your phone, open Profile → Preferences
2. Tap "App Version" 10 times
3. Copy the token and client secret from the "Developer Options" that appear

> Enable "Cloud Service" for each device in the SwitchBot app. Devices with it disabled are shown dimmed.

## Translations

- Dictionaries live in `src/i18n/`; `ja.ts` defines the keys.
- When adding a key, add it to every language file. Missing keys fail the type check in `npm run build`.
- To add a language, create a dictionary file and register it in `LANGS` and `DICTS` in `src/i18n/index.tsx`.
- The Rust side only returns error codes (`code` / `status` / `detail`); messages are built in the frontend.

## Project structure

```
src/                     Frontend (React)
  api.ts                 Calls to Rust commands and API types
  devices.ts             Device kinds, categories and status summaries
  home.ts                Home sections, filters and status request order
  history.ts             Climate history statistics and axis helpers
  prefs.ts               Favorites, hidden devices and ordering
  windowControls.ts      Window button style setting
  updater.ts             Update checks, download and install
  mock.ts                Demo data for browser previews
  i18n/                  Translations
  components/
    Home.tsx             Main view (fetching, auto-refresh, commands)
    DeviceCard.tsx       Tile for a physical device
    HistorySheet.tsx     Climate history (charts and table)
    ThermostatControls.tsx  Thermostat mode and target temperature
    RemoteCard.tsx       Tile for an IR remote
    Onboarding.tsx       First-run setup
    Settings.tsx         Settings sheet
    SortableGrid.tsx     Drag-and-drop grid (@dnd-kit)
    TrayPanel.tsx        Tray quick panel (same frontend in a separate window)
    UpdateBanner.tsx     "New version available" notification
    WindowControls.tsx   Close / minimize / maximize buttons
src-tauri/               Backend (Rust)
  src/switchbot.rs       API client (HMAC-SHA256 signing)
  src/credentials.rs     Credential storage (keyring)
  src/error.rs           Error codes returned to the frontend
  src/history.rs         Climate history storage and background recording schedule
  src/lib.rs             Tauri commands, tray, shortcuts, window effects
scripts/
  sync-version.mjs       Copies the version to Cargo.toml (run by npm version)
  screenshots.ps1        Captures the README screenshots
.github/workflows/
  release.yml            Builds installers and automatically publishes a release on tag push
```

All API requests and signing happen in Rust, so the secret is never exposed to the WebView (JavaScript).

## Notes

- The SwitchBot API allows 10,000 calls per day. Settings shows the estimated daily usage.
- IR remotes cannot report their state, so the app shows the last command sent.
- `macOSPrivateApi` is enabled for transparent windows on macOS, which means the app cannot be submitted to the Mac App Store (regular distribution is fine).
