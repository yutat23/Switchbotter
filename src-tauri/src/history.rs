//! 環境の履歴。デバイスごとに CSV（時刻,温度,湿度,CO2[,明るさ]）へ追記する。
//! WebView は非表示中に止められることがあるため、記録は Rust 側で行う。

mod storage;

use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    ops::RangeInclusive,
    path::{Path, PathBuf},
    sync::{Condvar, Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::files::replace;
use crate::switchbot::valid_id;

/// バックグラウンドで取得する間隔（秒）
const INTERVAL: i64 = 10 * 60;
/// 記録どうしの最小間隔（秒）。画面側の更新時刻が少し揺れても10分ごとに残るよう、短めにする
const MIN_GAP: i64 = 9 * 60;
/// 保存期間（秒）
const RETENTION: i64 = 90 * 24 * 60 * 60;
const TEMPERATURE: RangeInclusive<f64> = -273.15..=1000.0;
const HUMIDITY: RangeInclusive<f64> = 0.0..=100.0;
const CO2: RangeInclusive<f64> = 0.0..=9999.0;

/// 1件の記録。フロントエンドには常に [時刻, 温度, 湿度, CO2, 明るさ] で渡す
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Sample(i64, Option<f64>, Option<f64>, Option<f64>, Option<u8>);

impl Sample {
    /// ステータスから記録する値を取り出す（どれもなければ None）
    fn from_status(at: i64, s: &Value) -> Option<Self> {
        let t = s["temperature"]
            .as_f64()
            .filter(|v| TEMPERATURE.contains(v));
        let h = s["humidity"].as_f64().filter(|v| HUMIDITY.contains(v));
        let c = s["CO2"].as_f64().filter(|v| CO2.contains(v));
        // 照明の調光率や人感・開閉センサーの brightness は対象外。
        let (field, max) = match s["deviceType"].as_str() {
            Some("Home Climate Panel") => ("brightness", 100),
            Some("Hub 3" | "Hub 4") => ("lightLevel", 10),
            _ => ("lightLevel", 20),
        };
        let light = s[field]
            .as_u64()
            .filter(|v| (1..=max).contains(v))
            .map(|v| v as u8);
        (t.is_some() || h.is_some() || c.is_some() || light.is_some())
            .then_some(Self(at, t, h, c, light))
    }

    /// 書き込み途中で壊れた行などは None にして読み飛ばす
    fn parse(line: &str) -> Option<Self> {
        Self::parse_since(line, 0)
    }

    /// 直近の推移を読むときは、期間外の行で列の確保や測定値の変換をしない。
    fn parse_since(line: &str, since: i64) -> Option<Self> {
        let mut cols = line.split(',');
        let at = cols
            .next()?
            .parse::<i64>()
            .ok()
            .filter(|t| (since.max(0)..=253_402_300_799).contains(t))?;
        let (t, h, c) = (cols.next()?, cols.next()?, cols.next()?);
        let light = match cols.next() {
            None | Some("") => None,
            Some(value) => {
                // 1〜20 の旧データの破損と区別できるように、拡張範囲は分母を付けて保存。
                let (raw, max) = value.strip_suffix("/100").map_or((value, 20), |v| (v, 100));
                Some(raw.parse::<u8>().ok().filter(|v| (1..=max).contains(v))?)
            }
        };
        if cols.next().is_some() {
            return None;
        }
        let num = |s: &str| {
            if s.is_empty() {
                Some(None)
            } else {
                s.parse::<f64>().ok().filter(|v| v.is_finite()).map(Some)
            }
        };
        let (t, h, c) = (num(t)?, num(h)?, num(c)?);
        (t.is_some() || h.is_some() || c.is_some() || light.is_some())
            .then_some(Self(at, t, h, c, light))
    }

    fn line(&self) -> String {
        let num = |v: Option<f64>| v.map(|n| n.to_string()).unwrap_or_default();
        // 0.4.1 の記録は保存期間の整理時にも4列のまま残す。
        let light = self
            .4
            .map(|level| {
                if level > 20 {
                    format!(",{level}/100")
                } else {
                    format!(",{level}")
                }
            })
            .unwrap_or_default();
        format!(
            "{},{},{},{}{light}\n",
            self.0,
            num(self.1),
            num(self.2),
            num(self.3)
        )
    }
}

/// 記録の設定。画面を開く前から記録できるようにファイルへ保存する
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
struct Config {
    /// ウィンドウを隠している間も取得するか
    background: bool,
    /// 記録するデバイス
    devices: Vec<String>,
}

impl Config {
    fn load(dir: &Path) -> AppResult<Self> {
        let path = dir.join("config.json");
        if path.is_symlink() {
            return Err(io_err(std::io::Error::from(
                std::io::ErrorKind::InvalidInput,
            )));
        }
        let text = match fs::read_to_string(path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(io_err(e)),
        };
        let mut config: Self =
            serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(io_err)?;
        config.devices = normalize_devices(config.devices);
        Ok(config)
    }

    fn save(&self, dir: &Path) -> AppResult<()> {
        let text = serde_json::to_string(self).map_err(io_err)?;
        replace(&dir.join("config.json"), &text).map_err(io_err)
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Recording {
    background: bool,
    count: usize,
    failed: Vec<String>,
}

// 拡張子を付けても Windows のデバイス名として解釈される名前は使わない。
// https://learn.microsoft.com/windows/win32/fileio/naming-a-file
fn valid_record_id(id: &str) -> bool {
    if !valid_id(id) {
        return false;
    }
    if !matches!(id.len(), 3 | 4) {
        return true;
    }
    let upper = id.to_ascii_uppercase();
    !matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !((upper.starts_with("COM") || upper.starts_with("LPT"))
            && matches!(upper.as_bytes().get(3), Some(b'1'..=b'9')))
}

fn normalize_devices(devices: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    devices
        .into_iter()
        .filter(|id| valid_record_id(id) && seen.insert(id.clone()))
        .collect()
}

#[derive(Clone, Copy, PartialEq)]
enum PendingConfig {
    /// 読めなかった設定を初期値で上書きしない。
    Load,
    /// 連携解除後は古い設定を読み戻さず、解除の保存を再試行する。
    Reset,
}

#[derive(Default)]
struct Inner {
    config: Config,
    config_pending: Option<PendingConfig>,
    /// 記録の削除より前に始まったステータス取得を区別する。
    generation: u64,
    /// 最後に記録した時刻
    last: HashMap<String, i64>,
    /// 直近の追記に失敗した機器。状態の取得と記録の保存は別々に扱う。
    failed: HashSet<String>,
    /// 最後にバックグラウンド取得を試みた時刻（失敗時に毎分やり直さないため）
    tried: HashMap<String, i64>,
}

pub struct History {
    dir: PathBuf,
    inner: Mutex<Inner>,
    changed: Condvar,
}

fn io_err(e: impl ToString) -> AppError {
    AppError::with("history", e)
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

/// 前回から gap 秒以上たったか。時計が戻されたときも記録が止まらないようにする
fn elapsed(last: Option<&i64>, now: i64, gap: i64) -> bool {
    last.is_none_or(|&t| t > now || now.saturating_sub(t) >= gap)
}

impl History {
    pub fn open(dir: PathBuf, now: i64) -> AppResult<Self> {
        fs::create_dir_all(&dir).map_err(io_err)?;
        let config = Config::load(&dir);
        let h = Self {
            dir,
            changed: Condvar::new(),
            inner: Mutex::new(Inner {
                config_pending: config.is_err().then_some(PendingConfig::Load),
                config: config.unwrap_or_default(),
                ..Default::default()
            }),
        };
        h.prune(now)?;
        Ok(h)
    }

    fn lock(&self) -> AppResult<MutexGuard<'_, Inner>> {
        self.inner
            .lock()
            .map_err(|_| AppError::with("internal", "lock poisoned"))
    }

    fn restore_config(&self, inner: &mut Inner) -> AppResult<()> {
        match inner.config_pending {
            Some(PendingConfig::Load) => inner.config = Config::load(&self.dir)?,
            Some(PendingConfig::Reset) => inner.config.save(&self.dir)?,
            None => return Ok(()),
        }
        inner.config_pending = None;
        Ok(())
    }

    /// ID をそのままファイル名に使うため、区切り文字や予約名は受け付けない。
    fn path(&self, id: &str) -> AppResult<PathBuf> {
        if !valid_record_id(id) {
            return Err(AppError::with("history", "invalid device id"));
        }
        Ok(self.dir.join(format!("{id}.csv")))
    }

    #[cfg(test)]
    fn configure(&self, background: bool, devices: Vec<String>) -> AppResult<()> {
        self.update(Some(background), Some(devices)).map(|_| ())
    }

    /// 連携解除後は、設定の保存に失敗しても古い対象の自動取得や遅れて届く記録を止める。
    pub fn disconnect(&self) -> AppResult<()> {
        let mut inner = self.lock()?;
        let changed = inner.config_pending.is_some() || inner.config != Config::default();
        inner.generation = inner.generation.wrapping_add(1);
        inner.config = Config::default();
        inner.config_pending = changed.then_some(PendingConfig::Reset);
        inner.failed.clear();
        inner.tried.clear();
        self.restore_config(&mut inner)
    }

    /// 一覧の同期と記録スイッチを分ける。通信障害で一覧がないときも前回の対象は保つ。
    pub fn update(
        &self,
        background: Option<bool>,
        devices: Option<Vec<String>>,
    ) -> AppResult<Recording> {
        let mut inner = self.lock()?;
        // 両方を明示する場合だけ、元の値を読み込まずに更新できる。
        if background.is_none() || devices.is_none() {
            self.restore_config(&mut inner)?;
        }
        let config = Config {
            background: background.unwrap_or(inner.config.background),
            devices: devices
                .map(normalize_devices)
                .unwrap_or_else(|| inner.config.devices.clone()),
        };
        if inner.config_pending.is_some() || inner.config != config {
            config.save(&self.dir)?;
            inner.failed.retain(|id| config.devices.contains(id));
            inner.config = config;
            inner.config_pending = None;
            if inner.config.background && !inner.config.devices.is_empty() {
                self.changed.notify_one();
            }
        }
        Ok(Recording {
            background: inner.config.background,
            count: inner.config.devices.len(),
            failed: inner
                .config
                .devices
                .iter()
                .filter(|id| inner.failed.contains(*id))
                .cloned()
                .collect(),
        })
    }

    /// 記録がオフなら毎分起きずに、設定変更か次の整理まで待つ。
    /// オンまたは設定の読み出し待ちなら、スリープ復帰や一時的な読み取り失敗に備えて再確認する。
    pub fn wait(&self, until_prune: i64) -> AppResult<()> {
        let timeout = Duration::from_secs(until_prune.clamp(1, 24 * 60 * 60) as u64);
        let (inner, result) = self
            .changed
            .wait_timeout_while(self.lock()?, timeout, |inner| {
                inner.config_pending.is_none()
                    && (!inner.config.background || inner.config.devices.is_empty())
            })
            .map_err(|_| AppError::with("internal", "lock poisoned"))?;
        drop(inner);
        // 有効化や対象の変更と同時に画面が行う状態取得と競合しないようにする。
        if !result.timed_out() {
            std::thread::sleep(Duration::from_secs(60).min(timeout));
        }
        Ok(())
    }

    /// 取得待ちの間に非表示・記録オフ・別の更新があった場合はリクエストを省く。
    pub fn still_due(&self, id: &str, now: i64) -> bool {
        self.lock().is_ok_and(|inner| {
            inner.config.background
                && inner.config.devices.iter().any(|d| d == id)
                && elapsed(inner.last.get(id), now, INTERVAL)
        })
    }

    pub fn generation(&self) -> AppResult<u64> {
        Ok(self.lock()?.generation)
    }

    /// 取得したステータスを記録する。削除前の応答や前回から間もない測定は無視する。
    pub fn record(&self, id: &str, status: &Value, now: i64, generation: u64) -> AppResult<bool> {
        let mut inner = self.lock()?;
        if generation != inner.generation
            || !inner.config.devices.iter().any(|d| d == id)
            || !elapsed(inner.last.get(id), now, MIN_GAP)
        {
            return Ok(false);
        }
        let Some(sample) = Sample::from_status(now, status) else {
            return Ok(false);
        };
        if let Err(error) = storage::append(&self.path(id)?, &sample) {
            inner.failed.insert(id.to_owned());
            return Err(io_err(error));
        }
        inner.failed.remove(id);
        inner.last.insert(id.to_string(), now);
        Ok(true)
    }

    /// バックグラウンドで取得すべきデバイス。返したものは「試した」ことにする
    pub fn take_due(&self, now: i64) -> Vec<String> {
        let Ok(mut inner) = self.lock() else {
            return vec![];
        };
        if self.restore_config(&mut inner).is_err() || !inner.config.background {
            return vec![];
        }
        let due: Vec<String> = inner
            .config
            .devices
            .iter()
            .filter(|id| {
                elapsed(inner.last.get(*id), now, INTERVAL)
                    && elapsed(inner.tried.get(*id), now, INTERVAL)
            })
            .cloned()
            .collect();
        for id in &due {
            inner.tried.insert(id.clone(), now);
        }
        due
    }

    /// since 以降の記録を古い順に返す
    pub fn read(&self, id: &str, since: i64) -> AppResult<Vec<Sample>> {
        let path = self.path(id)?;
        let bytes = {
            let _guard = self.lock()?;
            storage::read(&path).map_err(io_err)?
        };
        let mut samples: Vec<_> = String::from_utf8_lossy(&bytes)
            .lines()
            .filter_map(|line| Sample::parse_since(line, since))
            .collect();
        samples.sort_by_key(|s| s.0);
        Ok(samples)
    }

    fn files(&self) -> AppResult<Vec<PathBuf>> {
        let mut paths = Vec::new();
        for entry in fs::read_dir(&self.dir).map_err(io_err)? {
            let entry = entry.map_err(io_err)?;
            let path = entry.path();
            if path.extension().is_some_and(|x| x == "csv")
                && path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(valid_record_id)
                && entry.file_type().map_err(io_err)?.is_file()
            {
                paths.push(path);
            }
        }
        Ok(paths)
    }

    /// 保存期間を過ぎた記録と壊れた行を消す
    pub fn prune(&self, now: i64) -> AppResult<()> {
        let mut inner = self.lock()?;
        for path in self.files()? {
            // 読めないファイルがあっても、他のデバイスの記録は続ける
            let Ok(Some(mut file)) = storage::recording(&path) else {
                continue;
            };
            let mut bytes = Vec::new();
            if file.read_to_end(&mut bytes).is_err() {
                continue;
            }
            drop(file);
            let text = String::from_utf8_lossy(&bytes);
            // 通常の起動時は確認と最終時刻の復元だけを行う。90日分の Sample や
            // 書き直し用の文字列を確保するのは整理が必要なファイルに限る。
            let since = now - RETENTION;
            let mut previous = 0;
            let mut latest = None;
            let clean = text.ends_with('\n')
                && text.lines().all(|line| {
                    let Some(sample) = Sample::parse_since(line, since) else {
                        return false;
                    };
                    if sample.0 < previous {
                        return false;
                    }
                    previous = sample.0;
                    if sample.0 <= now {
                        latest = Some(sample.0);
                    }
                    true
                });
            if !clean {
                let mut kept: Vec<_> = text
                    .lines()
                    .filter_map(|line| Sample::parse_since(line, since))
                    .collect();
                if kept.is_empty() {
                    let _ = fs::remove_file(&path);
                    continue;
                }
                kept.sort_by_key(|s| s.0);
                latest = kept.iter().rev().find(|s| s.0 <= now).map(|s| s.0);
                let next: String = kept.iter().map(Sample::line).collect();
                let _ = replace(&path, &next);
            }
            if let (Some(id), Some(at)) = (path.file_stem().and_then(|s| s.to_str()), latest) {
                inner.last.insert(id.to_string(), at);
            }
        }
        Ok(())
    }

    /// すべての記録を消す（設定は残す）
    pub fn clear(&self) -> AppResult<()> {
        let mut inner = self.lock()?;
        inner.generation = inner.generation.wrapping_add(1);
        let mut targets = Vec::new();
        for path in self.files()? {
            if storage::recording(&path).map_err(io_err)?.is_some() {
                targets.push(path);
            }
        }
        for path in targets {
            fs::remove_file(&path).map_err(io_err)?;
            if let Some(id) = path.file_stem().and_then(|s| s.to_str()) {
                inner.last.remove(id);
                inner.tried.remove(id);
                inner.failed.remove(id);
            }
        }
        inner.last.clear();
        inner.tried.clear();
        inner.failed.clear();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T0: i64 = 1_800_000_000;

    /// テストごとに空のフォルダーを使い、終わったら消す
    struct Tmp(PathBuf);
    impl Tmp {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("switchbotter-test-{}", uuid::Uuid::new_v4())))
        }
        fn open(&self, now: i64) -> History {
            History::open(self.0.clone(), now).unwrap()
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn 画面を開かずに起動しても記録設定と取得間隔を引き継ぐ() {
        let tmp = Tmp::new();
        let sensors = vec!["A".into(), "B".into()];
        let h = tmp.open(T0);
        h.configure(true, sensors).unwrap();
        h.record(
            "A",
            &json!({"temperature": 21.5}),
            T0,
            h.generation().unwrap(),
        )
        .unwrap();
        drop(h);

        // メインの機器一覧の取得や再設定は一度も行わない。
        let hidden = tmp.open(T0 + 60);
        assert_eq!(hidden.take_due(T0 + 60), ["B"]);
        assert!(hidden.take_due(T0 + 599).is_empty());
        assert_eq!(hidden.take_due(T0 + 600), ["A"]);
        hidden
            .record(
                "A",
                &json!({"temperature": 22}),
                T0 + 600,
                hidden.generation().unwrap(),
            )
            .unwrap();
        assert_eq!(hidden.read("A", T0).unwrap().len(), 2);
        hidden.update(Some(false), None).unwrap();
        assert!(!hidden.still_due("B", T0 + 660));
        assert!(tmp.open(T0 + 1200).take_due(T0 + 1200).is_empty());
    }

    #[test]
    fn 設定が書けないときも連携解除で自動取得と前回の応答を無効にする() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(true, vec!["A".into()]).unwrap();
        let old = h.generation().unwrap();
        let path = tmp.0.join("config.json");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(h.disconnect().is_err());
        assert!(!h.still_due("A", T0));
        assert!(h.take_due(T0 + INTERVAL).is_empty());
        fs::remove_dir(&path).unwrap();
        // 復旧後に前回の設定ファイルが読めるようになっても、旧アカウントの取得を再開しない。
        fs::write(&path, r#"{"background":true,"devices":["A"]}"#).unwrap();
        assert!(h.take_due(T0 + INTERVAL * 2).is_empty());
        assert!(tmp.open(T0).take_due(T0 + INTERVAL * 3).is_empty());
        assert!(!h.update(None, Some(vec!["A".into()])).unwrap().background);
        assert!(!h.record("A", &json!({"temperature":22}), T0, old).unwrap());
        assert!(h.read("A", 0).unwrap().is_empty());
    }

    #[test]
    fn 一覧の通信失敗やスイッチの変更で記録対象を消さない() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(false, vec!["A".into(), "B".into()]).unwrap();
        assert_eq!(
            h.update(Some(true), None).unwrap(),
            Recording {
                background: true,
                count: 2,
                failed: vec![],
            }
        );
        let h = tmp.open(T0);
        assert_eq!(
            h.update(None, None).unwrap(),
            Recording {
                background: true,
                count: 2,
                failed: vec![],
            }
        );
        assert_eq!(h.take_due(T0), ["A", "B"]);
        // 正常な機器一覧でだけ対象を入れ替える。画面上のスイッチには影響しない。
        h.update(None, Some(vec!["C".into()])).unwrap();
        assert_eq!(h.take_due(T0 + INTERVAL), ["C"]);
        assert!(!h.still_due("A", T0 + INTERVAL));
        h.update(None, Some(vec![])).unwrap();
        assert!(tmp.open(T0 + INTERVAL).take_due(T0 + INTERVAL).is_empty());
    }

    #[test]
    fn 記録設定が読めない間は上書きせず画面なしでも再読込する() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["A".into()]).unwrap();
        let path = tmp.0.join("config.json");
        let saved = fs::read_to_string(&path).unwrap();
        let truncated = r#"{"background":true,"devices":["A"#;
        fs::write(&path, truncated).unwrap();

        let h = tmp.open(T0);
        assert!(h.take_due(T0).is_empty());
        assert_eq!(h.update(None, None).unwrap_err().code, "history");
        assert!(h.update(None, Some(vec!["B".into()])).is_err());
        assert!(h.update(Some(false), None).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), truncated);

        fs::write(&path, format!("\u{feff}{saved}")).unwrap();
        assert_eq!(h.take_due(T0 + 60), ["A"]);
        assert!(h.take_due(T0 + 61).is_empty());
        assert!(h.update(None, None).unwrap().background);
    }

    #[test]
    fn 一時的な読込エラーの後も設定の再試行で元のスイッチを保つ() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["A".into()]).unwrap();
        let path = tmp.0.join("config.json");
        let backup = tmp.0.join("saved.json");
        fs::rename(&path, &backup).unwrap();
        // ファイルの代わりにディレクトリを置き、OS に依存せず読み取りエラーにする。
        fs::create_dir(&path).unwrap();
        let h = tmp.open(T0);
        assert!(h.update(None, Some(vec!["B".into()])).is_err());
        assert!(h.take_due(T0).is_empty());
        fs::remove_dir(&path).unwrap();
        fs::rename(backup, &path).unwrap();

        let saved = h.update(None, Some(vec!["B".into()])).unwrap();
        assert!(saved.background);
        assert_eq!(tmp.open(T0).take_due(T0), ["B"]);
        // 連携解除は記録設定が破損していても古いアカウントの対象を外せる。
        fs::write(&path, "{").unwrap();
        tmp.open(T0).configure(false, vec![]).unwrap();
        assert_eq!(
            tmp.open(T0).update(None, None).unwrap(),
            Recording {
                background: false,
                count: 0,
                failed: vec![],
            }
        );
    }

    #[test]
    fn 正常な90日分を起動時に書き直さず記録時刻を復元する() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["A".into()]).unwrap();
        let path = tmp.0.join("A.csv");
        // 数値の表記と改行も含め、整理の必要がなければ元の形式を変えない。
        let data: String = (0..90 * 144)
            .map(|i| format!("{},21.00,45,,8\r\n", T0 - RETENTION + i * INTERVAL + 30))
            .collect();
        fs::write(&path, &data).unwrap();
        let h = tmp.open(T0);
        assert_eq!(fs::read_to_string(path).unwrap(), data);
        assert_eq!(h.read("A", T0 - 86400).unwrap().len(), 144);
        assert!(h.take_due(T0 + 29).is_empty());
        assert_eq!(h.take_due(T0 + 30), ["A"]);
    }

    #[test]
    fn 改行がない最終行や順不同の記録も次の追記前に整理する() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["A".into()]).unwrap();
        let file = tmp.0.join("A.csv");
        fs::write(&file, format!("{T0},20,,\n{},18,,", T0 - 600)).unwrap();
        let h = tmp.open(T0);
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            format!("{},18,,\n{T0},20,,\n", T0 - 600)
        );
        h.record(
            "A",
            &json!({"temperature": 22}),
            T0 + INTERVAL,
            h.generation().unwrap(),
        )
        .unwrap();
        assert_eq!(h.read("A", 0).unwrap().len(), 3);
    }

    #[test]
    fn 対象デバイスだけを間隔をあけて記録する() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        let s = json!({ "temperature": 21.5, "humidity": 40 });
        assert!(!h.record("A1", &s, T0, h.generation().unwrap()).unwrap());
        assert!(h.read("A1", 0).unwrap().is_empty());

        h.configure(false, vec!["A1".into(), "B1".into()]).unwrap();
        assert!(h.record("A1", &s, T0, h.generation().unwrap()).unwrap());
        assert!(!h
            .record("A1", &s, T0 + 300, h.generation().unwrap())
            .unwrap());
        h.record("A1", &s, T0 + 598, h.generation().unwrap())
            .unwrap();
        h.record("B1", &json!({ "power": "on" }), T0, h.generation().unwrap())
            .unwrap();
        assert_eq!(
            h.read("A1", 0).unwrap(),
            vec![
                Sample(T0, Some(21.5), Some(40.0), None, None),
                Sample(T0 + 598, Some(21.5), Some(40.0), None, None)
            ]
        );
        assert_eq!(h.read("A1", T0 + 1).unwrap().len(), 1);
        assert!(h.read("B1", 0).unwrap().is_empty());
    }

    #[test]
    fn バックグラウンドの対象は十分ごとで失敗しても連続しない() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(false, vec!["A1".into()]).unwrap();
        assert!(h.take_due(T0).is_empty());
        h.configure(true, vec!["A1".into()]).unwrap();
        assert_eq!(h.take_due(T0), ["A1"]);
        assert!(h.take_due(T0 + 60).is_empty());
        assert_eq!(h.take_due(T0 + 600), ["A1"]);
        // 画面側で記録されたばかりなら取得しない
        h.record(
            "A1",
            &json!({ "temperature": 20 }),
            T0 + 1100,
            h.generation().unwrap(),
        )
        .unwrap();
        assert!(h.take_due(T0 + 1200).is_empty());
        assert_eq!(h.take_due(T0 + 1700), ["A1"]);
    }

    #[test]
    fn 再起動後も設定と記録が残り古い行と壊れた行は消える() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["A1".into()]).unwrap();
        let old = T0 - RETENTION - 1;
        fs::write(
            tmp.0.join("A1.csv"),
            format!("{old},1,,\nこわれた行\n{T0},20.5,,600\n17"),
        )
        .unwrap();
        let h = tmp.open(T0 + 60);
        assert_eq!(
            h.read("A1", 0).unwrap(),
            vec![Sample(T0, Some(20.5), None, Some(600.0), None)]
        );
        assert!(h.take_due(T0 + 60).is_empty());
        assert_eq!(h.take_due(T0 + 600), ["A1"]);
        h.clear().unwrap();
        assert!(h.read("A1", 0).unwrap().is_empty());
    }

    #[test]
    fn 明るさを追記しても旧形式の記録と一緒に読める() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["hub".into()]).unwrap();
        let path = tmp.0.join("hub.csv");
        fs::write(&path, format!("{T0},21.5,45,600\n")).unwrap();
        let h = tmp.open(T0);
        let status =
            json!({"deviceType":"Hub 2", "temperature":22, "humidity":48, "lightLevel":20});
        h.record("hub", &status, T0 + 100, h.generation().unwrap())
            .unwrap();
        h.record("hub", &status, T0 + 600, h.generation().unwrap())
            .unwrap();
        h.record(
            "hub",
            &json!({"lightLevel":1}),
            T0 + 1200,
            h.generation().unwrap(),
        )
        .unwrap();
        let reopened = tmp.open(T0 + 1250);
        let records = reopened.read("hub", T0).unwrap();
        assert_eq!(
            serde_json::to_value(&records).unwrap(),
            json!([
                [T0, 21.5, 45.0, 600.0, null],
                [T0 + 600, 22.0, 48.0, null, 20],
                [T0 + 1200, null, null, null, 1],
            ])
        );
        assert!(fs::read_to_string(&path)
            .unwrap()
            .starts_with(&format!("{T0},21.5,45,600\n")));
        assert!(reopened.take_due(T0 + 1250).is_empty());
        reopened.prune(T0 + RETENTION + 1).unwrap();
        assert_eq!(reopened.read("hub", 0).unwrap(), records[1..]);
    }

    #[test]
    fn 明るさは有効な段階値だけを記録する() {
        for value in [json!("dim"), json!("bright"), json!(75)] {
            assert!(Sample::from_status(T0, &json!({"brightness":value})).is_none());
        }
        for level in [json!(0), json!(-1), json!(2.5), json!(21), json!("bright")] {
            assert!(Sample::from_status(T0, &json!({"lightLevel":level})).is_none());
        }
        for model in ["Hub 3", "Hub 4"] {
            let status = json!({"deviceType":model,"temperature":20,"lightLevel":11});
            assert_eq!(
                Sample::from_status(T0, &status),
                Some(Sample(T0, Some(20.0), None, None, None))
            );
            let status = json!({"deviceType":model,"lightLevel":10});
            assert_eq!(Sample::from_status(T0, &status).unwrap().4, Some(10));
        }
        assert!(Sample::parse("111,2,3,,22").is_none());
        assert!(Sample::parse("111,2,3,,4,5").is_none());
    }

    #[test]
    fn 破損したバイトや時刻の逆転が混じっても指定期間を読める() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        fs::write(
            tmp.0.join("A.csv"),
            b"300,15,,\n200,10,,\r\n250,\xff,,\n100,5,,\n",
        )
        .unwrap();
        assert_eq!(
            h.read("A", 200).unwrap(),
            vec![
                Sample(200, Some(10.0), None, None, None),
                Sample(300, Some(15.0), None, None, None),
            ]
        );
    }

    #[test]
    fn 不正なデバイスidを拒否する() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        for id in ["../config", "con", "PRN", "Aux", "nul", "com1", "LPT9"] {
            assert!(h.path(id).is_err());
        }
        assert!(h.path("CON1a").is_ok());
    }

    #[test]
    fn 記録削除前からの応答は捨てて開始後の記録は残す() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(true, vec!["A".into()]).unwrap();
        let old = h.generation().unwrap();
        h.clear().unwrap();
        h.record("A", &json!({"temperature":19}), T0, old).unwrap();
        assert!(h.read("A", T0).unwrap().is_empty());
        h.record(
            "A",
            &json!({"temperature":21}),
            T0 + 1,
            h.generation().unwrap(),
        )
        .unwrap();
        assert_eq!(h.read("A", T0).unwrap()[0].1, Some(21.0));
    }

    #[test]
    fn 別用途の数値csvを整理削除追記せず記録失敗と復旧を伝える() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(true, vec!["A".into(), "B".into()]).unwrap();
        let a = tmp.0.join("A.csv");
        let b = tmp.0.join("B.csv");
        let c = tmp.0.join("C.csv");
        let table = format!("time,price,tax,total\n{T0},20,1,21\n");
        let list = "1,20,1,21\n2,40,2,42\n";
        fs::write(&a, &table).unwrap();
        fs::write(&b, list).unwrap();
        fs::write(&c, "1700000000,12,15000,6\n").unwrap();
        h.prune(T0).unwrap();
        h.clear().unwrap();
        let generation = h.generation().unwrap();
        for id in ["A", "B"] {
            assert!(h
                .record(id, &json!({"temperature":20}), T0, generation)
                .is_err());
        }
        assert_eq!(fs::read_to_string(&a).unwrap(), table);
        assert_eq!(fs::read_to_string(&b).unwrap(), list);
        assert_eq!(fs::read_to_string(&c).unwrap(), "1700000000,12,15000,6\n");
        assert!(h.read("A", 0).is_err());
        assert_eq!(h.update(None, None).unwrap().failed, ["A", "B"]);
        fs::remove_file(&a).unwrap();
        assert!(h
            .record("A", &json!({"temperature":23}), T0, generation)
            .unwrap());
        assert_eq!(h.update(None, None).unwrap().failed, ["B"]);
        assert!(h
            .update(None, Some(vec!["A".into()]))
            .unwrap()
            .failed
            .is_empty());
        assert_eq!(h.read("A", 0).unwrap()[0].1, Some(23.0));
    }

    #[test]
    fn 書き込みが途切れた後の測定値を別行に追記する() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(true, vec!["A".into()]).unwrap();
        let path = tmp.0.join("A.csv");
        fs::write(&path, format!("{T0},17,,\n1234,")).unwrap();
        h.record(
            "A",
            &json!({"humidity":44}),
            T0 + 600,
            h.generation().unwrap(),
        )
        .unwrap();
        let values = h.read("A", 0).unwrap();
        assert_eq!(values.len(), 2);
        assert_eq!(values[1].2, Some(44.0));
    }

    #[cfg(unix)]
    #[test]
    fn 設定ファイルがリンクなら参照先の機器を取得せず設定も書き換えない() {
        let tmp = Tmp::new();
        tmp.open(T0);
        let other = tempfile::tempdir().unwrap();
        let path = other.path().join("other.json");
        let data = r#"{"background":true,"devices":["A"]}"#;
        fs::write(&path, data).unwrap();
        std::os::unix::fs::symlink(&path, tmp.0.join("config.json")).unwrap();
        let h = tmp.open(T0);
        assert!(h.take_due(T0).is_empty());
        assert!(h.update(None, None).is_err());
        assert!(h.disconnect().is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), data);
    }

    #[cfg(unix)]
    #[test]
    fn 履歴フォルダーの外へのリンクは読み書きも削除もしない() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        h.configure(true, vec!["A".into()]).unwrap();
        let other = tempfile::tempdir().unwrap();
        let path = other.path().join("other.csv");
        let data = format!("{T0},20,,\n");
        fs::write(&path, &data).unwrap();
        let link = tmp.0.join("A.csv");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(h.read("A", 0).is_err());
        assert!(h
            .record("A", &json!({"temperature":23}), T0, h.generation().unwrap())
            .is_err());
        h.prune(T0 + RETENTION + 1).unwrap();
        h.clear().unwrap();
        assert!(link.is_symlink());
        assert_eq!(fs::read_to_string(path).unwrap(), data);
    }

    #[test]
    fn 壊れた行を除去しても書き出したcsvは消さない() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        let export = tmp.0.join("Switchbotter.csv");
        let data = "timestamp_utc,temperature_c,humidity_pct,co2_ppm,light_level,light_max\r\n2026-12-29T12:00:00.000Z,21,60,,,\r\n";
        fs::write(&export, data).unwrap();
        let path = tmp.0.join("A.csv");
        let mut damaged = format!("{T0},18,,\n").into_bytes();
        damaged.extend_from_slice(b"\xff\n");
        fs::write(&path, damaged).unwrap();
        h.prune(T0 + 1).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), format!("{T0},18,,\n"));
        h.clear().unwrap();
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(&export).unwrap(), data);
    }

    #[test]
    fn 古い設定の重複や不正なidを除き取得直前にも対象を確認する() {
        let tmp = Tmp::new();
        let _ = tmp.open(T0);
        fs::write(
            tmp.0.join("config.json"),
            r#"{"background":true,"devices":["A","A","../../config","B",""]}"#,
        )
        .unwrap();
        let h = tmp.open(T0);
        assert_eq!(h.take_due(T0), ["A", "B"]);
        assert!(h.still_due("A", T0 + 1));
        h.record(
            "A",
            &json!({"temperature":19}),
            T0 + 2,
            h.generation().unwrap(),
        )
        .unwrap();
        assert!(!h.still_due("A", T0 + 3));
        h.configure(true, vec!["A".into()]).unwrap();
        assert!(!h.still_due("B", T0 + 3));
        h.configure(false, vec!["A".into()]).unwrap();
        assert!(!h.still_due("A", T0 + 1000));
        assert!(tmp.open(T0 + 1000).take_due(T0 + 1000).is_empty());
    }

    #[test]
    fn 古い記録と拡張範囲を区別し異常値を除く() {
        for text in [
            "100,NaN,,",
            "100,,inf,",
            "100,,,",
            "-1,12,,",
            "100,,,,101/100",
        ] {
            assert!(Sample::parse(text).is_none());
        }
        let status = json!({"deviceType":"Home Climate Panel", "brightness":85, "humidity":180});
        let sample = Sample::from_status(T0, &status).unwrap();
        assert_eq!(sample, Sample(T0, None, None, None, Some(85)));
        assert_eq!(Sample::parse(sample.line().trim()), Some(sample));
        assert!(
            Sample::from_status(T0, &json!({"deviceType":"Motion Sensor","brightness":8}))
                .is_none()
        );
    }

    #[test]
    fn 時計を戻した後に直近の有効な記録から間隔を計算する() {
        let tmp = Tmp::new();
        let _ = tmp.open(T0);
        fs::write(
            tmp.0.join("A.csv"),
            format!("{T0},20,,\n{},18,,\n", T0 + 3600),
        )
        .unwrap();
        let h = tmp.open(T0 + 30);
        h.configure(true, vec!["A".into()]).unwrap();
        assert!(h.take_due(T0 + 60).is_empty());
        assert_eq!(h.take_due(T0 + 600), ["A"]);
    }
}
