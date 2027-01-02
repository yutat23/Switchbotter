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
<summary>Compare readings and export CSV</summary>

![Temperature history for four devices and per-device statistics](docs/screenshots/en/compare.png)

![Reading history](docs/screenshots/en/history.png)

</details>

<details>
<summary>Settings</summary>

![Settings](docs/screenshots/en/settings.png)

</details>

<sub>Screenshots use demo data from this branch. The latest published release may look different.</sub>

## Download

Get the latest installer from [Releases](https://github.com/yutat23/Switchbotter/releases/latest).

| OS | File |
| --- | --- |
| Windows 10 / 11 | `Switchbotter_<version>_x64-setup.exe` (or the `.msi`) |
| macOS 10.15+ (Apple Silicon / Intel) | `Switchbotter_<version>_universal.dmg` |

Enter your [token and secret](#getting-your-token-and-secret) at first launch. The app will notify you of new versions. See [Auto-update](#auto-update) for distribution details.

> The installers do not have OS code signatures yet. If your OS displays a warning, verify the source and file before continuing. See [Development](#development) to build from source.

## Features

### Home and rooms

- **Home** summarizes temperatures, powered devices and locks. Choose a summary to see all devices in that category. Star devices and groups to put them in **Favorites**. Switchbotter fetches those devices first.
- Under **Rooms**, select **New room**, name it and choose devices and IR remotes. Each device can belong to one room. Move it from **Unassigned** or from its tile menu. Drag rooms to reorder them or change the display order in the editor. Deleting a room preserves device history and groups.
- **Room readings** show temperature, humidity, CO₂ and light levels, with 24-hour trends where readings are available. Choose a sensor for each measurement. Select the room name to control its devices or the warning to see devices that need attention.
- **Powered on** shows physical devices that report being on. It excludes IR remotes.
- **Needs attention** lets you filter by device alerts (including unlocked doors and jammed locks), low batteries (20% or less) and failed requests. A device with multiple issues counts once in the total. Retry all failed requests from Home, or search in Needs attention to retry only matching devices.
- **Search** matches names, models, categories and rooms, including collapsed sections on Home. Separate terms with spaces to require all of them, for example `Bedroom light`. Search treats full-width and half-width forms alike and matches hiragana with katakana.

### Controls

- **Devices** support power, brightness, light color, curtain movement and position, locks, robot vacuums and radiator thermostats. The [Relay Switch 2PM](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/plugs-switches/relay-switch-2pm.md) has a separate control for each channel.
- **Unlocking** requires two presses within three seconds. Press Esc, move focus away or hide the window to cancel. After a lock or unlock command, Switchbotter checks the device for up to about a minute, since the cloud can report the previous state for a while. If the result still differs from the request, it shows the reported state with a warning. An interrupted connection never triggers an automatic resend.
- **Groups** are created with the + button. In mixed groups, power, brightness and curtain controls apply only to compatible devices. Group actions exclude hidden devices, devices with cloud service off, press-mode Bots, dual-channel relays and locks.
- **IR remotes** control air conditioners, TVs, lights and DIY remotes by button name. The app displays the last command sent.
- Open **Scenes** to run a scene created in the SwitchBot mobile app. About four seconds later, Home and the quick panel check the physical devices they can control. This uses additional API calls based on the device count. Running several scenes in quick succession combines the checks.
- **Quick panel** opens when you click the tray icon (menu bar on macOS). Use it to control favorites and run scenes. Closing the main window leaves the app running in the tray. Right-click the icon to quit.

### History and refresh

- Choose **History** in the sidebar to compare up to four devices on the same timeline. Pick a measurement and time range, search by room or device name, then select devices in the table. Light levels are grouped by scale. Gaps longer than 45 minutes break the line.
- Move the pointer over the chart to see each device’s nearest reading and its timestamp. Use the chart button at the end of a row to open that device with the same time range and measurement.
- Open **History** by choosing a measurement in a room or on a device tile. The chart and table show readings, minimums, averages and maximums over 24 hours, 7, 30 or 90 days. Use the arrow keys, Home and End to explore the chart.
- **Save CSV** exports all measurements in the selected range. The app shows local times. The CSV uses UTC timestamps followed by temperature (°C), humidity (%), CO₂ (ppm), light level and its scale maximum. Missing readings are blank. Device names and IDs are omitted.
- Light levels range from 1 to 20 on Hub 2 and the [Presence Sensor](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/sensors/presence-sensor.md), 1 to 10 on Hub 3 and Hub 4, and 1 to 100 on the [Home Climate Panel](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/climate-control/home-climate-panel.md). Sensors that report only bright or dim show their current state.
- **Auto-refresh** runs every 1, 5, 15 or 30 minutes, or can be turned off. Periodic refresh pauses while the main window is hidden. Manual actions, opening the panel and checking command results can also use API calls.
- **Recording** takes a sample when status is fetched, about once per 10 minutes at most. Readings stay on this computer for 90 days. **Disconnecting keeps local readings and rooms.** To remove readings, choose **Delete readings** in Settings before disconnecting.
- If the device list fails to load at startup, a previous list on this computer lets you view and export saved readings. This fallback is read-only. It cannot control devices or change the recording targets. Disconnecting clears the cached list.
- If a reading cannot be saved, you can still see the current value. The warning identifies the affected devices. Check free space and write permissions, then choose **Refresh and save** to take a new reading.
- Enable **Record environmental data in the background** to poll eligible sensors about every 10 minutes while the app runs in the tray, even with auto-refresh off. The app uses the last synced device list, skips hidden devices and devices with cloud service off, and avoids polling again when it has a recent reading. The setting is off by default. Recording pauses when the app exits or the computer sleeps.

### Appearance and shortcuts

- Switch between **grid and list** in the toolbar. Select a section heading to collapse it. Click a device name or right-click a tile to assign it to a room, hide it, refresh it or move it. Drag tiles and scenes to reorder them. Choose **Undo** immediately after hiding a device to restore its favorite status too. You can also unhide devices later in Settings.
- Choose **System**, **Light** or **Dark**. On Windows, choose a window button style. The app remembers the window position, size, layout and order on this computer.
- Choose Japanese, English, Simplified Chinese, Traditional Chinese, Korean, German or French. The default follows your system language.
- **Launch at login** resumes background recording with your saved settings. The main window and quick panel each load only when you first open them.
- **Save memory in the menu bar** (macOS) and **Save memory in the tray** (Windows) are on by default. The main window and quick panel each unload about five minutes after you close them and reload when reopened. Turn this setting off to keep both windows in memory. Background recording follows your recording preference either way.
  - Minimizing to the Dock or taskbar and hiding the app with ⌘H on macOS keep the main window loaded.
  - Windows stay loaded while settings, history or a menu is open, a room is selected, a search or edit is in progress, or a command awaits confirmation. The app also keeps any window with unsaved settings loaded. If it cannot read your credentials, the main window stays loaded.
- **Update checks** run when Home loads and every six hours while it stays loaded. Select **Update** to download, verify the signature and install. You can check manually, turn off automatic checks or enable launch at login in Settings.

| Action | Windows | macOS |
| --- | --- | --- |
| Show or hide the main window from any app | `Ctrl + Alt + S` | `⌘ ⌥ S` |
| Refresh all | `Ctrl + R` | `⌘ R` |
| Search the current view | `Ctrl + F` | `⌘ F` |
| Settings | `Ctrl + ,` | `⌘ ,` |
| Open the selected tile’s menu | `Shift + F10` | `Shift + F10` |
| Navigate, choose or dismiss a menu item | `↑ ↓` / `Enter` / `Esc` | `↑ ↓` / `Enter` / `Esc` |

## Requirements

To control BLE devices such as Bot or Curtain over the cloud, use a compatible SwitchBot Hub and enable Cloud Service for each device.

To build from source, install the following tools.

- Node.js 18, 20 or 22+ (UI tests require 20.6 or later, 22+ recommended)
- Rust (stable)
- Windows: WebView2 (included in Windows 11) and Visual Studio C++ Build Tools
- macOS: Xcode Command Line Tools

## Development

```bash
npm ci
npm run dev                           # Start the browser demo server
npm run tauri dev                     # Launch the desktop app
npm run tauri build -- --no-bundle    # Build only the executable
```

Open the demo at [localhost:1420](http://localhost:1420). It uses sample devices and readings from `src/mock.ts`. No credentials are needed and controls have no effect on real devices. Settings persist in the browser. Use a fresh private window to try the sample rooms from scratch.

| What to try | Demo |
| --- | --- |
| Living room, bedroom, climate panel, presence sensor and dual relay | [Rooms and extra devices](http://localhost:1420/?rooms&extra&lang=en) |
| Compare up to four devices and view statistics | [History comparison](http://localhost:1420/?rooms&extra&lang=en#compare) |
| View history when the device list fails to load (open the previous demo first) | [Saved readings](http://localhost:1420/?catalog-error&lang=en) |
| Retry loading the recording settings | [Recording settings](http://localhost:1420/?config-error&lang=en) |
| Recover from a failed write | [Refresh and save](http://localhost:1420/?write-error=M1&lang=en) |
| Temperature, humidity and CO₂ charts, table and CSV | [History](http://localhost:1420/?rooms&lang=en#history) |
| Retry failed requests | [Offline devices](http://localhost:1420/?rooms&offline=L2,M1&lang=en) |
| Favorites and scenes | [Quick panel](http://localhost:1420/?lang=en#tray) |
| Retry reading credentials and see first-run setup | [Retry and start the demo](http://localhost:1420/?keychain-error&setup&lang=en) |

### Tests and builds

```bash
npm test
npm run build
npx playwright install chromium webkit     # First run only
npm run test:ui                           # Build and test in Chromium
npx playwright test --browser=webkit      # Test the same build in WebKit
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

`npm run test:ui` starts a preview server on `127.0.0.1:14639`. The tests use sample data and Tauri's mock APIs, so they don't access your credentials or real devices. To run them in Microsoft Edge on Windows, set `PLAYWRIGHT_CHANNEL` to `msedge` for that run.

Frontend tests cover rooms, search, history, command verification, cross-window state, idle window unloading, translations and permissions. Rust tests use temporary directories and sample data. On macOS they also check when the idle timer starts and stops. To create installers in `src-tauri/target/release/bundle/`, run `npm run tauri build` with the release signing key configured.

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
  useHomeData.ts         Device lists, auto-refresh and recording targets
  useRecording.ts        Recording preferences, deletion and write notifications
  useHistory.ts          Shared chart data and notifications for new readings
  idle.ts                Idle window unloading and unsaved edit protection
  status.ts              Status queue, command verification and shared cache
  queue.ts               Concurrency limits for status, commands and history
  commands.ts            Device, group and scene actions
  useRemoteState.ts      IR remote and thermostat settings
  history.ts             Charts, table statistics and CSV export
  comparison.ts          Shared time range, device selection and cursor navigation
  storage.ts             Local settings and retries
  theme.ts               Appearance and system theme changes
  rooms.ts               Room membership and sensor selection
  prefs.ts               Rooms, favorites, hidden devices and ordering
  windowControls.ts      Window button style setting
  updater.ts             Update checks, download and install
  mock.ts                Demo data for browser previews
  i18n/                  Translations
  components/
    Home.tsx             Main view and tile menus
    Attention.tsx        Issue filters and retries
    GroupEditor.tsx      Group membership and editing
    Sheet.tsx            Dialogs and focus management
    RoomTrend.tsx        Per-room trends over the last 24 hours
    DeviceCard.tsx       Tile for a physical device
    Rooms.tsx            Room monitoring and per-room device views
    RoomEditor.tsx       Room editing and device assignment
    HistorySheet.tsx     Reading history (charts and table)
    HistoryOverview.tsx  Comparison of readings across devices
    HistoryPlot.tsx      Shared time controls, chart scales and axes
    ThermostatControls.tsx  Thermostat mode and target temperature
    RemoteCard.tsx       Tile for an IR remote
    Onboarding.tsx       First-run setup
    Settings.tsx         Settings sheet
    SortableGrid.tsx     Drag-and-drop grid and item menus
    TrayPanel.tsx        Tray quick panel (same frontend in a separate window)
    UpdateBanner.tsx     "New version available" notification
    WindowControls.tsx   Close / minimize / maximize buttons
src-tauri/               Backend (Rust)
  src/switchbot.rs       API client (HMAC-SHA256 signing)
  src/credentials.rs     Credential storage (keyring)
  src/error.rs           Error codes returned to the frontend
  src/history.rs         Reading storage and background recording schedule
  src/history/storage.rs Reading file identification and appends
  src/files.rs           File replacement via a temporary file
  src/export.rs          CSV validation and native save dialog
  src/operations.rs      Command guards and sharing of requests in progress
  capabilities/          Permissions for each window
  permissions/           Command allowlists
  src/lib.rs             Tauri commands, tray, shortcuts, window effects
  src/macos_idle.rs      Timer for unloading idle windows on macOS
tests/                   Frontend and permission tests
e2e/                     Playwright tests for the demo and mocked Tauri commands
scripts/
  sync-version.mjs       Copies the version to Cargo.toml (run by npm version)
  screenshots.ps1        Captures the README screenshots
.github/workflows/
  release.yml            Builds installers and automatically publishes a release on tag push
```

At setup, Rust verifies the token and secret entered in the form and stores them in Windows Credential Manager or macOS Keychain. Credentials stay out of browser local storage. Rust signs API requests. [Tauri capabilities](https://v2.tauri.app/security/capabilities/) restrict account changes, reading history, exporting or deleting readings, autostart settings and updates to the main window.

## Notes

- Check the [SwitchBot API](https://github.com/OpenWonderLabs/SwitchBotAPI) usage limits. Settings estimates the calls for auto-refresh and background recording. Actual usage depends on manual actions and how long you keep the window open.
- IR remotes cannot report their state, so the app shows the last command sent.
- `macOSPrivateApi` is enabled for transparent windows on macOS, which means the app cannot be submitted to the Mac App Store (regular distribution is fine).
