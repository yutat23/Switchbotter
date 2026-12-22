//! 温湿度の履歴。デバイスごとに CSV（時刻,温度,湿度,CO2）へ追記する。
//! WebView は非表示中に止められることがあるため、記録は Rust 側で行う。

use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};

/// バックグラウンドで取得する間隔（秒）
const INTERVAL: i64 = 10 * 60;
/// 記録どうしの最小間隔（秒）。画面側の更新時刻が少し揺れても10分ごとに残るよう、短めにする
const MIN_GAP: i64 = 9 * 60;
/// 保存期間（秒）
const RETENTION: i64 = 90 * 24 * 60 * 60;

/// 1件の記録。フロントエンドには [時刻, 温度, 湿度, CO2] の配列で渡す
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Sample(i64, Option<f64>, Option<f64>, Option<f64>);

impl Sample {
    /// ステータスから記録する値を取り出す（どれもなければ None）
    fn from_status(at: i64, s: &Value) -> Option<Self> {
        let (t, h, c) = (s["temperature"].as_f64(), s["humidity"].as_f64(), s["CO2"].as_f64());
        (t.is_some() || h.is_some() || c.is_some()).then_some(Self(at, t, h, c))
    }

    /// 書き込み途中で壊れた行などは None にして読み飛ばす
    fn parse(line: &str) -> Option<Self> {
        let cols: Vec<&str> = line.split(',').collect();
        if cols.len() != 4 {
            return None;
        }
        let num = |s: &str| if s.is_empty() { Some(None) } else { s.parse().ok().map(Some) };
        Some(Self(cols[0].parse().ok()?, num(cols[1])?, num(cols[2])?, num(cols[3])?))
    }

    fn line(&self) -> String {
        let num = |v: Option<f64>| v.map(|n| n.to_string()).unwrap_or_default();
        format!("{},{},{},{}\n", self.0, num(self.1), num(self.2), num(self.3))
    }
}

/// 記録の設定。画面を開く前から記録できるようにファイルへ保存する
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct Config {
    /// ウィンドウを隠している間も取得するか
    background: bool,
    /// 記録するデバイス
    devices: Vec<String>,
}

#[derive(Default)]
struct Inner {
    config: Config,
    /// 最後に記録した時刻
    last: HashMap<String, i64>,
    /// 最後にバックグラウンド取得を試みた時刻（失敗時に毎分やり直さないため）
    tried: HashMap<String, i64>,
}

pub struct History {
    dir: PathBuf,
    inner: Mutex<Inner>,
}

fn io_err(e: impl ToString) -> AppError {
    AppError::with("history", e)
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// 前回から gap 秒以上たったか。時計が戻されたときも記録が止まらないようにする
fn elapsed(last: Option<&i64>, now: i64, gap: i64) -> bool {
    last.is_none_or(|&t| t > now || now - t >= gap)
}

/// 別名のファイルに書いてから置き換える（途中で終了しても元のファイルを壊さない）
fn replace(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text)?;
    fs::rename(tmp, path)
}

impl History {
    pub fn open(dir: PathBuf, now: i64) -> AppResult<Self> {
        fs::create_dir_all(&dir).map_err(io_err)?;
        let config = fs::read_to_string(dir.join("config.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let h = Self { dir, inner: Mutex::new(Inner { config, ..Default::default() }) };
        h.prune(now)?;
        Ok(h)
    }

    fn lock(&self) -> AppResult<MutexGuard<'_, Inner>> {
        self.inner.lock().map_err(|_| AppError::with("internal", "lock poisoned"))
    }

    /// ID をそのままファイル名に使うため、英数字以外は受け付けない
    fn path(&self, id: &str) -> AppResult<PathBuf> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(AppError::with("history", "invalid device id"));
        }
        Ok(self.dir.join(format!("{id}.csv")))
    }

    pub fn configure(&self, background: bool, devices: Vec<String>) -> AppResult<()> {
        let mut inner = self.lock()?;
        let config = Config { background, devices };
        let text = serde_json::to_string(&config).map_err(io_err)?;
        replace(&self.dir.join("config.json"), &text).map_err(io_err)?;
        inner.config = config;
        Ok(())
    }

    /// 取得したステータスを記録する（対象外のデバイスや、前回から間もないときは何もしない）
    pub fn record(&self, id: &str, status: &Value, now: i64) -> AppResult<()> {
        let mut inner = self.lock()?;
        if !inner.config.devices.iter().any(|d| d == id) || !elapsed(inner.last.get(id), now, MIN_GAP) {
            return Ok(());
        }
        let Some(sample) = Sample::from_status(now, status) else {
            return Ok(());
        };
        let mut file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.path(id)?)
            .map_err(io_err)?;
        file.write_all(sample.line().as_bytes()).map_err(io_err)?;
        inner.last.insert(id.to_string(), now);
        Ok(())
    }

    /// バックグラウンドで取得すべきデバイス。返したものは「試した」ことにする
    pub fn take_due(&self, now: i64) -> Vec<String> {
        let Ok(mut inner) = self.lock() else {
            return vec![];
        };
        if !inner.config.background {
            return vec![];
        }
        let due: Vec<String> = inner
            .config
            .devices
            .iter()
            .filter(|id| {
                elapsed(inner.last.get(*id), now, INTERVAL) && elapsed(inner.tried.get(*id), now, INTERVAL)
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
        let _guard = self.lock()?;
        match fs::read_to_string(path) {
            Ok(text) => {
                let mut v: Vec<Sample> =
                    text.lines().filter_map(Sample::parse).filter(|s| s.0 >= since).collect();
                v.sort_by_key(|s| s.0);
                Ok(v)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(e) => Err(io_err(e)),
        }
    }

    fn files(&self) -> AppResult<Vec<PathBuf>> {
        Ok(fs::read_dir(&self.dir)
            .map_err(io_err)?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "csv"))
            .collect())
    }

    /// 保存期間を過ぎた記録と壊れた行を消す
    pub fn prune(&self, now: i64) -> AppResult<()> {
        let mut inner = self.lock()?;
        for path in self.files()? {
            // 読めないファイルがあっても、他のデバイスの記録は続ける
            let Ok(text) = fs::read_to_string(&path) else { continue };
            let kept: Vec<Sample> =
                text.lines().filter_map(Sample::parse).filter(|s| s.0 >= now - RETENTION).collect();
            let next: String = kept.iter().map(Sample::line).collect();
            if next.is_empty() {
                let _ = fs::remove_file(&path);
            } else if next != text {
                let _ = replace(&path, &next);
            }
            if let (Some(id), Some(s)) = (path.file_stem().and_then(|s| s.to_str()), kept.last()) {
                inner.last.insert(id.to_string(), s.0);
            }
        }
        Ok(())
    }

    /// すべての記録を消す（設定は残す）
    pub fn clear(&self) -> AppResult<()> {
        let mut inner = self.lock()?;
        for path in self.files()? {
            fs::remove_file(path).map_err(io_err)?;
        }
        inner.last.clear();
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
    fn 対象デバイスだけを間隔をあけて記録する() {
        let tmp = Tmp::new();
        let h = tmp.open(T0);
        let s = json!({ "temperature": 21.5, "humidity": 40 });
        h.record("A1", &s, T0).unwrap();
        assert!(h.read("A1", 0).unwrap().is_empty());

        h.configure(false, vec!["A1".into(), "B1".into()]).unwrap();
        h.record("A1", &s, T0).unwrap();
        h.record("A1", &s, T0 + 300).unwrap();
        h.record("A1", &s, T0 + 598).unwrap();
        h.record("B1", &json!({ "power": "on" }), T0).unwrap();
        assert_eq!(
            h.read("A1", 0).unwrap(),
            vec![
                Sample(T0, Some(21.5), Some(40.0), None),
                Sample(T0 + 598, Some(21.5), Some(40.0), None)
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
        h.record("A1", &json!({ "temperature": 20 }), T0 + 1100).unwrap();
        assert!(h.take_due(T0 + 1200).is_empty());
        assert_eq!(h.take_due(T0 + 1700), ["A1"]);
    }

    #[test]
    fn 再起動後も設定と記録が残り古い行と壊れた行は消える() {
        let tmp = Tmp::new();
        tmp.open(T0).configure(true, vec!["A1".into()]).unwrap();
        let old = T0 - RETENTION - 1;
        fs::write(tmp.0.join("A1.csv"), format!("{old},1,,\nこわれた行\n{T0},20.5,,600\n17")).unwrap();
        let h = tmp.open(T0 + 60);
        assert_eq!(h.read("A1", 0).unwrap(), vec![Sample(T0, Some(20.5), None, Some(600.0))]);
        assert!(h.take_due(T0 + 60).is_empty());
        assert_eq!(h.take_due(T0 + 600), ["A1"]);
        h.clear().unwrap();
        assert!(h.read("A1", 0).unwrap().is_empty());
    }

    #[test]
    fn 不正なデバイスidを拒否する() {
        let tmp = Tmp::new();
        assert!(tmp.open(T0).read("../config", 0).is_err());
    }
}
