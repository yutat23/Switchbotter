mod credentials;
mod error;
mod history;
mod switchbot;

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

use credentials::Credentials;
use error::{AppError, AppResult};
use history::{History, Sample};
use reqwest::Method;
use serde_json::{json, Value};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

/// トレイのクイックパネルのウィンドウラベル
const PANEL: &str = "tray";
const PANEL_WIDTH: f64 = 340.0;
const PANEL_HEIGHT: f64 = 520.0;

struct AppState {
    client: reqwest::Client,
    /// 認証情報のキャッシュ（毎回キーチェーンを読まないため）
    creds: Mutex<Option<Credentials>>,
    vibrancy: AtomicBool,
    /// 今の認証情報で API 呼び出しが一度でも成功したか（401 の原因の推定に使う）
    api_ok: AtomicBool,
    /// パネルがフォーカス喪失で閉じた時刻（トレイクリックで即再表示されるのを防ぐ）
    panel_hidden_at: Mutex<Option<Instant>>,
    /// トレイメニューの項目（表示言語に合わせて文言を差し替える）
    tray_items: Mutex<Option<TrayItems>>,
    /// 温湿度の履歴（保存先が決まる setup で開く）
    history: OnceLock<History>,
}

struct TrayItems {
    show: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

fn lock_err<T>(_: T) -> AppError {
    AppError::with("internal", "lock poisoned")
}

impl AppState {
    fn creds(&self) -> AppResult<Credentials> {
        let mut guard = self.creds.lock().map_err(lock_err)?;
        if guard.is_none() {
            *guard = credentials::load()?;
        }
        guard.clone().ok_or_else(|| AppError::new("noCredentials"))
    }

    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> AppResult<Value> {
        let creds = self.creds()?;
        let result = switchbot::request(&self.client, &creds, method, path, body).await;
        match result {
            Ok(_) => self.api_ok.store(true, Ordering::Relaxed),
            // 401 は「認証失敗」と「1日の上限超過」を区別できない。
            // この認証情報で成功したことがあるなら、上限超過の可能性が高い
            Err(ref e) if e.code == "unauthorized" => {
                let code = if self.api_ok.load(Ordering::Relaxed) { "authOrLimit" } else { "auth" };
                return Err(AppError::new(code));
            }
            Err(_) => {}
        }
        result
    }

    fn history(&self) -> AppResult<&History> {
        self.history.get().ok_or_else(|| AppError::with("history", "not ready"))
    }

    /// ステータスを取得し、温湿度の対象デバイスなら履歴に残す
    async fn status(&self, device_id: &str) -> AppResult<Value> {
        let status = self.call(Method::GET, &format!("/devices/{device_id}/status"), None).await?;
        // 履歴を書けなくても、ステータスの表示は続ける
        if let Err(e) = self.history().and_then(|h| h.record(device_id, &status, history::now())) {
            eprintln!("履歴を記録できませんでした: {e:?}");
        }
        Ok(status)
    }
}

/// 履歴の保存先を開き、バックグラウンド記録と古い記録の削除を行うスレッドを始める
fn start_history(app: &AppHandle) -> AppResult<()> {
    let dir = app.path().app_data_dir().map_err(|e| AppError::with("history", e))?.join("history");
    let _ = app.state::<AppState>().history.set(History::open(dir, history::now())?);

    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let mut pruned = history::now();
        loop {
            // 起動直後は画面側の取得に任せる
            std::thread::sleep(Duration::from_secs(60));
            let Ok(h) = state.history() else { return };
            let now = history::now();
            if now - pruned >= 24 * 60 * 60 {
                pruned = now;
                let _ = h.prune(now);
            }
            if state.creds().is_err() {
                continue;
            }
            for id in h.take_due(now) {
                // 失敗しても次の周期でまた試す
                let _ = tauri::async_runtime::block_on(state.status(&id));
            }
        }
    });
    Ok(())
}

// ---------- コマンド（フロントエンドから呼ばれる） ----------

#[tauri::command]
fn has_credentials(state: State<'_, AppState>) -> bool {
    state.creds().is_ok()
}

#[tauri::command]
async fn save_credentials(
    state: State<'_, AppState>,
    token: String,
    secret: String,
) -> AppResult<()> {
    let creds = Credentials {
        token: token.trim().to_string(),
        secret: secret.trim().to_string(),
    };
    if creds.token.is_empty() || creds.secret.is_empty() {
        return Err(AppError::new("emptyCredentials"));
    }
    // 実際に API を呼んで有効か確認してから保存する
    switchbot::request(&state.client, &creds, Method::GET, "/devices", None)
        .await
        .map_err(|e| if e.code == "unauthorized" { AppError::new("auth") } else { e })?;
    credentials::save(&creds)?;
    *state.creds.lock().map_err(lock_err)? = Some(creds);
    state.api_ok.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
fn clear_credentials(state: State<'_, AppState>) -> AppResult<()> {
    credentials::clear()?;
    *state.creds.lock().map_err(lock_err)? = None;
    state.api_ok.store(false, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
async fn get_devices(state: State<'_, AppState>) -> AppResult<Value> {
    state.call(Method::GET, "/devices", None).await
}

#[tauri::command]
async fn get_device_status(state: State<'_, AppState>, device_id: String) -> AppResult<Value> {
    state.status(&device_id).await
}

/// 履歴を記録するデバイスと、バックグラウンドでも取得するかを設定する
#[tauri::command]
fn configure_history(state: State<'_, AppState>, background: bool, device_ids: Vec<String>) -> AppResult<()> {
    state.history()?.configure(background, device_ids)
}

#[tauri::command]
async fn get_history(state: State<'_, AppState>, device_id: String, since: i64) -> AppResult<Vec<Sample>> {
    state.history()?.read(&device_id, since)
}

#[tauri::command]
fn clear_history(state: State<'_, AppState>) -> AppResult<()> {
    state.history()?.clear()
}

#[tauri::command]
async fn send_command(
    state: State<'_, AppState>,
    device_id: String,
    command: String,
    parameter: Option<Value>,
    command_type: Option<String>,
) -> AppResult<Value> {
    let body = json!({
        "command": command,
        "parameter": parameter.unwrap_or_else(|| json!("default")),
        "commandType": command_type.unwrap_or_else(|| "command".into()),
    });
    state
        .call(Method::POST, &format!("/devices/{device_id}/commands"), Some(body))
        .await
}

#[tauri::command]
async fn get_scenes(state: State<'_, AppState>) -> AppResult<Value> {
    state.call(Method::GET, "/scenes", None).await
}

#[tauri::command]
async fn execute_scene(state: State<'_, AppState>, scene_id: String) -> AppResult<Value> {
    state
        .call(Method::POST, &format!("/scenes/{scene_id}/execute"), None)
        .await
}

#[tauri::command]
fn is_vibrancy_enabled(state: State<'_, AppState>) -> bool {
    state.vibrancy.load(Ordering::Relaxed)
}

#[tauri::command]
fn open_main_window(app: AppHandle) {
    hide_panel(&app);
    show_main(&app);
}

#[tauri::command]
fn hide_tray_panel(app: AppHandle) {
    hide_panel(&app);
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> AppResult<bool> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| AppError::with("autostart", e))
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> AppResult<()> {
    let launcher = app.autolaunch();
    let result = if enabled {
        launcher.enable()
    } else {
        launcher.disable()
    };
    result.map_err(|e| AppError::with("autostart", e))
}

/// トレイメニューの文言を表示言語に合わせて差し替える
#[tauri::command]
fn set_tray_labels(state: State<'_, AppState>, open: String, quit: String) {
    if let Ok(guard) = state.tray_items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items.show.set_text(open);
            let _ = items.quit.set_text(quit);
        }
    }
}

// ---------- ウィンドウ操作 ----------

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false);
        let focused = w.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = w.hide();
        } else {
            show_main(app);
        }
    }
}

fn hide_panel(app: &AppHandle) {
    if let Some(p) = app.get_webview_window(PANEL) {
        let _ = p.hide();
    }
}

/// トレイアイコンの近くにクイックパネルを表示する（表示中なら閉じる）
fn toggle_panel(app: &AppHandle, cursor: PhysicalPosition<f64>) {
    let Some(w) = app.get_webview_window(PANEL) else {
        return;
    };
    if w.is_visible().unwrap_or(false) {
        let _ = w.hide();
        return;
    }
    // 直前にフォーカス喪失で閉じたばかりなら（＝トレイをクリックして閉じた）再表示しない
    let state = app.state::<AppState>();
    let recently_hidden = state
        .panel_hidden_at
        .lock()
        .ok()
        .and_then(|t| *t)
        .is_some_and(|t| t.elapsed() < Duration::from_millis(300));
    if recently_hidden {
        return;
    }

    let size = w.outer_size().unwrap_or_default();
    let (pw, ph) = (size.width as f64, size.height as f64);
    let mut x = cursor.x - pw / 2.0;
    let mut y = cursor.y + 12.0;
    if let Ok(monitors) = w.available_monitors() {
        let hit = monitors.into_iter().find(|m| {
            let (p, s) = (m.position(), m.size());
            cursor.x >= p.x as f64
                && cursor.x < (p.x + s.width as i32) as f64
                && cursor.y >= p.y as f64
                && cursor.y < (p.y + s.height as i32) as f64
        });
        if let Some(m) = hit {
            let (p, s, scale) = (m.position(), m.size(), m.scale_factor());
            let (left, top) = (p.x as f64, p.y as f64);
            let (right, bottom) = (left + s.width as f64, top + s.height as f64);
            let margin = 10.0 * scale;
            // タスクバーが下にある（Windows）ならアイコンの上に、上にある（macOS）なら下に出す
            y = if cursor.y > (top + bottom) / 2.0 {
                cursor.y - ph - 36.0 * scale
            } else {
                cursor.y + 16.0 * scale
            };
            x = x.clamp(left + margin, (right - pw - margin).max(left + margin));
            y = y.clamp(top + margin, (bottom - ph - margin).max(top + margin));
        }
    }
    let _ = w.set_position(PhysicalPosition::new(x, y));
    let _ = w.show();
    let _ = w.set_focus();
    let _ = app.emit_to(PANEL, "tray-panel-opened", ());
}

/// すりガラス効果（Windows: Mica / macOS: vibrancy）を適用する
#[allow(unused_variables, unreachable_code)]
fn apply_vibrancy(window: &tauri::WebviewWindow, panel: bool) -> bool {
    #[cfg(target_os = "windows")]
    {
        return window_vibrancy::apply_mica(window, None).is_ok();
    }
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::NSVisualEffectMaterial;
        let (material, radius) = if panel {
            (NSVisualEffectMaterial::Popover, Some(12.0))
        } else {
            (NSVisualEffectMaterial::Sidebar, None)
        };
        return window_vibrancy::apply_vibrancy(window, material, None, radius).is_ok();
    }
    false
}

/// クイックパネル用のウィンドウを（非表示で）作っておく
fn build_panel(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html".into()))
        .title("Switchbotter")
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .build()?;
    apply_vibrancy(&w, true);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri_plugin_window_state::StateFlags;

    tauri::Builder::default()
        // 多重起動を防ぐ（2つ目を起動したら既存のウィンドウを前面に出す）。最初に登録する必要がある
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .manage(AppState {
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .expect("HTTP クライアントの初期化に失敗しました"),
            creds: Mutex::new(None),
            vibrancy: AtomicBool::new(false),
            api_ok: AtomicBool::new(false),
            panel_hidden_at: Mutex::new(None),
            tray_items: Mutex::new(None),
            history: OnceLock::new(),
        })
        // ログイン時の自動起動（自動起動時は --minimized でトレイに常駐したまま起動）
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        // ウィンドウの位置とサイズを記憶する（表示状態は記憶しない）
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .with_denylist(&[PANEL])
                .build(),
        )
        // 自動アップデート（GitHub Releases の latest.json を確認し、署名を検証して更新する）
        .plugin(tauri_plugin_updater::Builder::new().build())
        // 更新後の再起動に使う
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // メインウィンドウ（設定では非表示で作られる）
            if let Some(window) = app.get_webview_window("main") {
                let ok = apply_vibrancy(&window, false);
                app.state::<AppState>().vibrancy.store(ok, Ordering::Relaxed);
                if !std::env::args().any(|a| a == "--minimized") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            // 履歴を開けなくても、操作アプリとしては起動を続ける
            if let Err(e) = start_history(app.handle()) {
                eprintln!("履歴の記録を開始できませんでした: {e:?}");
            }
            build_panel(app.handle())?;

            // タスクトレイ（macOS ではメニューバー）
            // 左クリック: クイックパネル / 右クリック: メニュー
            // 文言は起動後にフロントエンドから表示言語に合わせて差し替えられる（set_tray_labels）
            let show = MenuItem::with_id(app, "show", "Open Switchbotter", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &sep, &quit])?;
            if let Ok(mut items) = app.state::<AppState>().tray_items.lock() {
                *items = Some(TrayItems { show: show.clone(), quit: quit.clone() });
            }
            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("Switchbotter")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } = event
                    {
                        toggle_panel(tray.app_handle(), position);
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            // グローバルショートカット: Ctrl+Alt+S（macOS は ⌘⌥S）でウィンドウ表示を切り替え
            {
                use tauri_plugin_global_shortcut::{
                    Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState,
                };
                #[cfg(target_os = "macos")]
                let mods = Modifiers::SUPER | Modifiers::ALT;
                #[cfg(not(target_os = "macos"))]
                let mods = Modifiers::CONTROL | Modifiers::ALT;
                let toggle = Shortcut::new(Some(mods), Code::KeyS);
                app.handle().plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(move |app, shortcut, event| {
                            if shortcut == &toggle && event.state() == ShortcutState::Pressed {
                                toggle_main(app);
                            }
                        })
                        .build(),
                )?;
                // 他アプリと競合して登録できなくても起動は続ける
                if let Err(e) = app.global_shortcut().register(toggle) {
                    eprintln!("グローバルショートカットを登録できませんでした: {e}");
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // 閉じるボタンではトレイに格納する（終了はトレイメニューから）
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let _ = window.hide();
            }
            // クイックパネルはフォーカスが外れたら閉じる
            WindowEvent::Focused(false) if window.label() == PANEL => {
                let _ = window.hide();
                if let Ok(mut t) = window.state::<AppState>().panel_hidden_at.lock() {
                    *t = Some(Instant::now());
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            has_credentials,
            save_credentials,
            clear_credentials,
            get_devices,
            get_device_status,
            configure_history,
            get_history,
            clear_history,
            send_command,
            get_scenes,
            execute_scene,
            is_vibrancy_enabled,
            open_main_window,
            hide_tray_panel,
            get_autostart,
            set_autostart,
            set_tray_labels,
        ])
        .run(tauri::generate_context!())
        .expect("アプリの起動に失敗しました");
}
