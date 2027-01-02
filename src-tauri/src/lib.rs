mod credentials;
mod error;
mod export;
mod files;
mod history;
#[cfg(target_os = "macos")]
mod macos_idle;
mod operations;
mod switchbot;

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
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
    creds: Mutex<Option<Arc<Credentials>>>,
    operations: operations::Operations,
    reads: operations::Reads,
    main_window: WindowState,
    panel_window: WindowState,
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

#[derive(Default)]
struct WindowState {
    phase: Mutex<WindowPhase>,
    vibrancy: AtomicBool,
    #[cfg(windows)]
    idle: AtomicBool,
    #[cfg(target_os = "macos")]
    idle: Mutex<macos_idle::IdleTimer>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum OpenWindow {
    Main,
    Panel(PhysicalPosition<f64>),
}

#[derive(Default)]
enum WindowPhase {
    #[default]
    Ready,
    Opening,
    Releasing,
    Reopen(OpenWindow),
}

impl WindowPhase {
    /// 解放と同時にクリックされたら、同じラベルを再利用できるまで表示を保留する。
    fn request(&mut self, request: OpenWindow) -> bool {
        match self {
            Self::Ready => {
                *self = Self::Opening;
                true
            }
            Self::Opening => false,
            Self::Releasing | Self::Reopen(_) => {
                *self = Self::Reopen(request);
                false
            }
        }
    }
}

#[cfg(test)]
mod window_tests {
    use super::*;

    #[test]
    fn 生成中の多重起動を防ぎ解放中は最後の表示要求を保つ() {
        let mut phase = WindowPhase::default();
        assert!(phase.request(OpenWindow::Main));
        assert!(!phase.request(OpenWindow::Main));
        assert!(matches!(phase, WindowPhase::Opening));

        phase = WindowPhase::Releasing;
        let old = OpenWindow::Panel(PhysicalPosition::new(20., 30.));
        let new = OpenWindow::Panel(PhysicalPosition::new(70., 80.));
        assert!(!phase.request(old));
        assert!(!phase.request(new));
        let WindowPhase::Reopen(request) = std::mem::take(&mut phase) else {
            panic!("表示要求が失われました");
        };
        assert_eq!(request, new);
        assert!(phase.request(request));
    }
}

impl AppState {
    fn window(&self, label: &str) -> &WindowState {
        if label == PANEL {
            &self.panel_window
        } else {
            &self.main_window
        }
    }
}

fn lock_err<T>(_: T) -> AppError {
    AppError::with("internal", "lock poisoned")
}

impl AppState {
    fn creds(&self) -> AppResult<Arc<Credentials>> {
        let mut guard = self.creds.lock().map_err(lock_err)?;
        if guard.is_none() {
            *guard = credentials::load()?.map(Arc::new);
        }
        guard.clone().ok_or_else(|| AppError::new("noCredentials"))
    }

    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> AppResult<Value> {
        let creds = self.creds()?;
        let result = switchbot::request(&self.client, &creds, method, path, body).await;
        // 連携解除や再連携をまたいだ古い応答を、別のセッションに返さない。
        let active = self.creds.lock().map_err(lock_err)?;
        if !active
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &creds))
        {
            return Err(AppError::new("noCredentials"));
        }
        match result {
            Ok(_) => self.api_ok.store(true, Ordering::Relaxed),
            // 401 は「認証失敗」と「1日の上限超過」を区別できない。
            // この認証情報で成功したことがあるなら、上限超過の可能性が高い
            Err(ref e) if e.code == "unauthorized" => {
                let code = if self.api_ok.load(Ordering::Relaxed) {
                    "authOrLimit"
                } else {
                    "auth"
                };
                return Err(AppError::new(code));
            }
            Err(_) => {}
        }
        result
    }

    fn history(&self) -> AppResult<&History> {
        self.history
            .get()
            .ok_or_else(|| AppError::with("history", "not ready"))
    }

    /// 連携解除後に再起動して設定だけが残っていた場合も、新しい認証情報で旧機器を取得しない。
    fn reset_recording_targets(&self) {
        if let Some(h) = self.history.get() {
            if let Err(e) = h.disconnect() {
                eprintln!("履歴の自動取得を解除できませんでした: {e:?}");
            }
        }
    }

    /// ステータスを取得し、温湿度の対象デバイスなら履歴に残す
    async fn status(&self, app: &AppHandle, device_id: &str) -> AppResult<Value> {
        switchbot::check_id(device_id)?;
        self.reads
            .get(device_id, || self.fetch_status(app, device_id))
            .await
    }

    async fn fetch_status(&self, app: &AppHandle, device_id: &str) -> AppResult<Value> {
        let recording = self.history().and_then(|h| Ok((h, h.generation()?)));
        let status = self
            .call(Method::GET, &format!("/devices/{device_id}/status"), None)
            .await?;
        switchbot::check_status(device_id, &status)?;
        // 履歴を書けなくても、ステータスの表示は続ける
        match recording
            .and_then(|(h, generation)| h.record(device_id, &status, history::now(), generation))
        {
            Ok(true) => {
                // 画面を作らず、開いているグラフにだけ記録の追加を知らせる。
                let _ = app.emit_to("main", "history-recorded", device_id);
            }
            Ok(false) => {}
            Err(e) => {
                eprintln!("履歴を記録できませんでした: {e:?}");
                let _ = app.emit_to("main", "history-write-failed", device_id);
            }
        }
        Ok(status)
    }
}

/// 履歴の保存先を開き、バックグラウンド記録と古い記録の削除を行うスレッドを始める
fn start_history(app: &AppHandle) -> AppResult<()> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::with("history", e))?
        .join("history");
    let _ = app
        .state::<AppState>()
        .history
        .set(History::open(dir, history::now())?);

    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let Ok(h) = state.history() else { return };
        let mut pruned = history::now();
        // トレイだけで起動した場合は、画面の取得を待たずに前回の続きから記録する。
        if !std::env::args().any(|a| a == "--minimized") {
            std::thread::sleep(Duration::from_secs(60));
        }
        loop {
            let now = history::now();
            if now < pruned || now - pruned >= 24 * 60 * 60 {
                pruned = now;
                let _ = h.prune(now);
            }
            for id in h.take_due(now) {
                if !h.still_due(&id, history::now()) {
                    continue;
                }
                if state.creds().is_err() {
                    break;
                }
                // 個別の失敗なら次の機器へ進む。アカウント全体の制限は次の周期まで待つ。
                if let Err(e) = tauri::async_runtime::block_on(state.status(&app, &id)) {
                    if matches!(
                        e.code,
                        "auth" | "authOrLimit" | "noCredentials" | "rateLimit"
                    ) {
                        break;
                    }
                }
            }
            if h.wait(pruned + 24 * 60 * 60 - history::now()).is_err() {
                return;
            }
        }
    });
    Ok(())
}

// ---------- コマンド（フロントエンドから呼ばれる） ----------

#[tauri::command]
fn has_credentials(state: State<'_, AppState>) -> AppResult<bool> {
    match state.creds() {
        Ok(_) => Ok(true),
        Err(e) if e.code == "noCredentials" => Ok(false),
        Err(e) => Err(e),
    }
}

#[tauri::command]
async fn save_credentials(
    state: State<'_, AppState>,
    token: String,
    secret: String,
) -> AppResult<Value> {
    let creds = Credentials {
        token: token.trim().to_string(),
        secret: secret.trim().to_string(),
    };
    if creds.token.is_empty() || creds.secret.is_empty() {
        return Err(AppError::new("emptyCredentials"));
    }
    // 実際に API を呼んで有効か確認してから保存する
    let devices = switchbot::request(&state.client, &creds, Method::GET, "/devices", None)
        .await
        .map_err(|e| {
            if e.code == "unauthorized" {
                AppError::new("auth")
            } else {
                e
            }
        })?;
    switchbot::check_devices(&devices)?;
    let mut active = state.creds.lock().map_err(lock_err)?;
    credentials::save(&creds)?;
    state.reads.invalidate(None);
    state.reset_recording_targets();
    *active = Some(Arc::new(creds));
    state.api_ok.store(true, Ordering::Relaxed);
    Ok(devices)
}

#[tauri::command]
fn clear_credentials(state: State<'_, AppState>) -> AppResult<()> {
    let mut active = state.creds.lock().map_err(lock_err)?;
    credentials::clear()?;
    state.reads.invalidate(None);
    *active = None;
    state.api_ok.store(false, Ordering::Relaxed);
    state.reset_recording_targets();
    Ok(())
}

#[tauri::command]
async fn get_devices(state: State<'_, AppState>) -> AppResult<Value> {
    state
        .reads
        .get("/devices", || state.call(Method::GET, "/devices", None))
        .await
}

#[tauri::command]
async fn get_device_status(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: String,
) -> AppResult<Value> {
    state.status(&app, &device_id).await
}

/// 履歴を記録するデバイスと、バックグラウンドでも取得するかを設定する
#[tauri::command]
fn configure_history(
    state: State<'_, AppState>,
    background: Option<bool>,
    device_ids: Option<Vec<String>>,
) -> AppResult<history::Recording> {
    let active = state.creds.lock().map_err(lock_err)?;
    if active.is_none() {
        return Err(AppError::new("noCredentials"));
    }
    state.history()?.update(background, device_ids)
}

#[tauri::command]
async fn get_history(
    state: State<'_, AppState>,
    device_id: String,
    since: i64,
) -> AppResult<Vec<Sample>> {
    state.history()?.read(&device_id, since)
}

#[tauri::command]
fn clear_history(state: State<'_, AppState>) -> AppResult<()> {
    let result = state.history()?.clear();
    state.reads.invalidate(None);
    result
}

#[tauri::command]
async fn send_command(
    state: State<'_, AppState>,
    device_id: String,
    command: String,
    parameter: Option<Value>,
    command_type: Option<String>,
) -> AppResult<Value> {
    switchbot::check_id(&device_id)?;
    let _operation = state.operations.start(&device_id)?;
    let body = json!({
        "command": command,
        "parameter": parameter.unwrap_or_else(|| json!("default")),
        "commandType": command_type.unwrap_or_else(|| "command".into()),
    });
    let result = state
        .call(
            Method::POST,
            &format!("/devices/{device_id}/commands"),
            Some(body),
        )
        .await;
    state.reads.invalidate(Some(&device_id));
    result
}

#[tauri::command]
async fn get_scenes(state: State<'_, AppState>) -> AppResult<Value> {
    state
        .reads
        .get("/scenes", || state.call(Method::GET, "/scenes", None))
        .await
}

#[tauri::command]
async fn execute_scene(state: State<'_, AppState>, scene_id: String) -> AppResult<Value> {
    switchbot::check_id(&scene_id)?;
    let _operation = state.operations.start(&format!("scene:{scene_id}"))?;
    let result = state
        .call(Method::POST, &format!("/scenes/{scene_id}/execute"), None)
        .await;
    state.reads.invalidate(None);
    result
}

#[tauri::command]
fn is_vibrancy_enabled(window: tauri::WebviewWindow, state: State<'_, AppState>) -> bool {
    state
        .window(window.label())
        .vibrancy
        .load(Ordering::Relaxed)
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

/// 画面から任意の URL を開けないように、リンク先は Rust 側で固定する。
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum GithubPage {
    Repository,
    NewIssue,
}

#[tauri::command(async)]
fn open_github(page: GithubPage) -> AppResult<()> {
    let url = match page {
        GithubPage::Repository => "https://github.com/yutat23/Switchbotter",
        GithubPage::NewIssue => "https://github.com/yutat23/Switchbotter/issues/new/choose",
    };
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| AppError::with("openLink", e))
}

/// 最小化起動では WebView を作らないので、前回の表示言語のメニューを復元する。
fn tray_labels(app: &AppHandle) -> Option<(String, String)> {
    let path = app.path().app_config_dir().ok()?.join("tray-labels.json");
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

#[tauri::command]
fn set_tray_labels(app: AppHandle, state: State<'_, AppState>, open: String, quit: String) {
    if let Ok(guard) = state.tray_items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items.show.set_text(&open);
            let _ = items.quit.set_text(&quit);
        }
    }
    let labels = (open, quit);
    if tray_labels(&app).as_ref() != Some(&labels) {
        if let (Ok(dir), Ok(json)) = (app.path().app_config_dir(), serde_json::to_vec(&labels)) {
            let _ = std::fs::create_dir_all(&dir);
            let _ = std::fs::write(dir.join("tray-labels.json"), json);
        }
    }
}

// ---------- ウィンドウ操作 ----------

/// 非表示中も操作後の確認や設定の保存は続ける。表示時には通常モードに戻す。
#[cfg(windows)]
fn set_window_idle(app: &AppHandle, label: &str, idle: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;

    let Some(view) = app.get_webview_window(label) else {
        return;
    };
    let state = app.state::<AppState>();
    let mode = &state.window(label).idle;
    if mode.swap(idle, Ordering::AcqRel) == idle {
        return;
    }
    let result = view.with_webview(move |platform| {
        let controller = platform.controller();
        // SAFETY: Tauri が所有する WebView2 の UI スレッド上でのみ COM を使用する。
        // 古いランタイムでは拡張インターフェイスを取得できなくても表示切替は行う。
        unsafe {
            let _ = controller.SetIsVisible(!idle);
            if let Ok(webview) = controller
                .CoreWebView2()
                .and_then(|v| v.cast::<ICoreWebView2_19>())
            {
                let level = if idle {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = webview.SetMemoryUsageTargetLevel(level);
            }
        }
    });
    if result.is_err() {
        mode.store(!idle, Ordering::Release);
    }
}

#[cfg(target_os = "macos")]
fn update_idle_timer(app: &AppHandle, label: &str, change: macos_idle::Change) -> AppResult<()> {
    let state = app.state::<AppState>();
    let mut timer = state.window(label).idle.lock().map_err(lock_err)?;
    let app = app.clone();
    let label = label.to_owned();
    timer.update(change, move |generation| {
        let _ = app.emit_to(
            label.as_str(),
            &format!("idle-release-due-{label}"),
            generation,
        );
    });
    Ok(())
}

#[cfg(target_os = "macos")]
fn set_window_idle(app: &AppHandle, label: &str, idle: bool) {
    // ⌘H や別のデスクトップへの切り替えは格納として扱わない。
    let _ = update_idle_timer(app, label, macos_idle::Change::Stowed(idle));
}

#[cfg(not(any(windows, target_os = "macos")))]
fn set_window_idle(_app: &AppHandle, _label: &str, _idle: bool) {}

#[tauri::command]
fn set_idle_release_ready(window: tauri::WebviewWindow, ready: bool) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    update_idle_timer(
        window.app_handle(),
        window.label(),
        macos_idle::Change::Ready(ready),
    )?;
    #[cfg(not(target_os = "macos"))]
    let _ = (window, ready);
    Ok(())
}

fn build_window(app: &AppHandle, label: &str) -> tauri::Result<tauri::WebviewWindow> {
    let panel = label == PANEL;
    let w = if panel {
        WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html".into()))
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
            .build()?
    } else {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == label)
            .ok_or_else(|| std::io::Error::other("missing main window configuration"))?;
        WebviewWindowBuilder::from_config(app, config)?.build()?
    };
    app.state::<AppState>()
        .window(label)
        .vibrancy
        .store(apply_vibrancy_to(&w, panel), Ordering::Relaxed);
    Ok(w)
}

/// 呼び出し元の格納済み画面だけを解放する。Dock やタスクバーへの最小化は保持する。
#[tauri::command]
fn release_idle_window(window: tauri::WebviewWindow, generation: Option<u32>) -> AppResult<()> {
    let state = window.state::<AppState>();
    let slot = state.window(window.label());
    if window.is_visible().unwrap_or(true) || window.is_minimized().unwrap_or(true) {
        return Ok(());
    }
    let mut phase = slot.phase.lock().map_err(lock_err)?;
    #[cfg(target_os = "macos")]
    let eligible = slot
        .idle
        .lock()
        .map_err(lock_err)?
        .accepts(generation, Instant::now());
    #[cfg(not(target_os = "macos"))]
    let _ = generation;
    #[cfg(windows)]
    let eligible = slot.idle.load(Ordering::Acquire);
    #[cfg(not(any(windows, target_os = "macos")))]
    let eligible = false;
    if matches!(*phase, WindowPhase::Ready) && eligible {
        // destroy はイベントをキューに積む。実際の完了は RunEvent::WindowEvent で受け取る。
        window
            .destroy()
            .map_err(|e| AppError::with("internal", e))?;
        *phase = WindowPhase::Releasing;
    }
    Ok(())
}

/// 初回と解放後だけワーカーで生成する。Windows ではイベント中の同期生成を避ける。
fn open_window(app: &AppHandle, request: OpenWindow) {
    let label = match request {
        OpenWindow::Main => "main",
        OpenWindow::Panel(_) => PANEL,
    };
    let state = app.state::<AppState>();
    let slot = state.window(label);
    if !slot
        .phase
        .lock()
        .is_ok_and(|mut phase| phase.request(request))
    {
        return;
    }
    let show = move |w: tauri::WebviewWindow| match request {
        OpenWindow::Main => {
            set_window_idle(w.app_handle(), "main", false);
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        OpenWindow::Panel(cursor) => position_panel(w, cursor),
    };
    if let Some(w) = app.get_webview_window(label) {
        show(w);
        if let Ok(mut phase) = slot.phase.lock() {
            *phase = WindowPhase::Ready;
        }
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        match build_window(&app, label) {
            Ok(w) => show(w),
            Err(e) => eprintln!("ウィンドウ {label} を開けませんでした: {e}"),
        }
        if let Ok(mut phase) = app.state::<AppState>().window(label).phase.lock() {
            *phase = WindowPhase::Ready;
        }
    });
}

fn show_main(app: &AppHandle) {
    open_window(app, OpenWindow::Main);
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false);
        let focused = w.is_focused().unwrap_or(false);
        if visible && focused {
            if w.hide().is_ok() {
                set_window_idle(app, "main", true);
            }
            return;
        }
    }
    show_main(app);
}

fn hide_panel(app: &AppHandle) {
    if let Some(p) = app.get_webview_window(PANEL) {
        if p.hide().is_ok() {
            set_window_idle(app, PANEL, true);
        }
    }
}

/// トレイアイコンの近くにクイックパネルを表示する（表示中なら閉じる）
fn toggle_panel(app: &AppHandle, cursor: PhysicalPosition<f64>) {
    open_window(app, OpenWindow::Panel(cursor));
}

fn position_panel(w: tauri::WebviewWindow, cursor: PhysicalPosition<f64>) {
    if w.is_visible().unwrap_or(false) {
        hide_panel(w.app_handle());
        return;
    }
    // 直前にフォーカス喪失で閉じたばかりなら（＝トレイをクリックして閉じた）再表示しない
    let state = w.state::<AppState>();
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
    set_window_idle(w.app_handle(), PANEL, false);
    let _ = w.show();
    let _ = w.set_focus();
    let _ = w.emit_to(PANEL, "tray-panel-opened", ());
}

/// 画面はワーカーでも作るため、メインスレッドが必要な macOS では処理を移して結果を待つ。
/// メインスレッドから呼んだ場合はその場で実行される。
#[cfg(target_os = "macos")]
fn apply_vibrancy_to(window: &tauri::WebviewWindow, panel: bool) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(apply_vibrancy(&target, panel));
        })
        .is_ok()
        && rx.recv().unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
fn apply_vibrancy_to(window: &tauri::WebviewWindow, panel: bool) -> bool {
    apply_vibrancy(window, panel)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri_plugin_window_state::StateFlags;

    let app = tauri::Builder::default()
        // 多重起動を防ぐ（2つ目を起動したら既存のウィンドウを前面に出す）。最初に登録する必要がある
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app)
        }))
        .manage(AppState {
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("HTTP クライアントの初期化に失敗しました"),
            creds: Mutex::new(None),
            operations: operations::Operations::default(),
            reads: operations::Reads::default(),
            main_window: WindowState::default(),
            panel_window: WindowState::default(),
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
            // 画面の有無に関係なく保存済みの設定で記録を再開する。
            if let Err(e) = start_history(app.handle()) {
                eprintln!("履歴の記録を開始できませんでした: {e:?}");
            }

            // タスクトレイ（macOS ではメニューバー）
            // 左クリック: クイックパネル / 右クリック: メニュー
            // 文言は起動後にフロントエンドから表示言語に合わせて差し替えられる（set_tray_labels）
            let (open_label, quit_label) = tray_labels(app.handle())
                .unwrap_or_else(|| ("Open Switchbotter".into(), "Quit".into()));
            let show = MenuItem::with_id(app, "show", open_label, true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", quit_label, true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &sep, &quit])?;
            if let Ok(mut items) = app.state::<AppState>().tray_items.lock() {
                *items = Some(TrayItems {
                    show: show.clone(),
                    quit: quit.clone(),
                });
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

            // ログイン時の常駐起動では、最初に開くまでどちらの WebView も必要ない。
            if !std::env::args().any(|a| a == "--minimized") {
                let window = build_window(app.handle(), "main")?;
                window.show()?;
                let _ = window.set_focus();
            }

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
                if window.hide().is_ok() {
                    set_window_idle(window.app_handle(), "main", true);
                }
            }
            // クイックパネルはフォーカスが外れたら閉じる
            WindowEvent::Focused(false) if window.label() == PANEL => {
                hide_panel(window.app_handle());
                if let Ok(mut t) = window.state::<AppState>().panel_hidden_at.lock() {
                    *t = Some(Instant::now());
                }
            }
            #[cfg(windows)]
            WindowEvent::Resized(size) if window.label() == "main" => {
                // WebView を隠した直後にもフォーカス通知が来る。表示は明示的な
                // show_main / position_panel と最小化からの復元時だけ再開する。
                let idle = window
                    .state::<AppState>()
                    .main_window
                    .idle
                    .load(Ordering::Acquire);
                let zero = size.width == 0 || size.height == 0;
                if zero != idle && window.is_visible().unwrap_or(false) {
                    set_window_idle(
                        window.app_handle(),
                        "main",
                        window.is_minimized().unwrap_or(zero),
                    );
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
            export::save_history_csv,
            clear_history,
            send_command,
            get_scenes,
            execute_scene,
            is_vibrancy_enabled,
            open_main_window,
            hide_tray_panel,
            set_idle_release_ready,
            release_idle_window,
            get_autostart,
            set_autostart,
            set_tray_labels,
            open_github,
        ])
        .build(tauri::generate_context!())
        .expect("アプリの起動に失敗しました");

    let mut keep_alive = false;
    app.run(move |app, event| match event {
        // 常駐起動後、まだウィンドウを作っていなくても Dock から開けるようにする。
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => show_main(app),
        tauri::RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } => {
            let state = app.state::<AppState>();
            let slot = state.window(&label);
            let Ok(mut phase) = slot.phase.lock() else {
                return;
            };
            #[cfg(target_os = "macos")]
            let _ = update_idle_timer(app, &label, macos_idle::Change::Destroyed);
            let previous = std::mem::take(&mut *phase);
            drop(phase);
            if matches!(previous, WindowPhase::Releasing | WindowPhase::Reopen(_)) {
                keep_alive = app.webview_windows().is_empty();
            }
            if let WindowPhase::Reopen(request) = previous {
                open_window(app, request);
            }
        }
        // 最後の画面の解放による自動終了だけを止める。トレイの「終了」は code がある。
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } if std::mem::take(&mut keep_alive) => {
            api.prevent_exit();
        }
        _ => {}
    });
}
