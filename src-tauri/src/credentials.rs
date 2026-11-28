//! 認証情報（トークン・シークレット）を OS の資格情報ストアに保存する
//! Windows: 資格情報マネージャー / macOS: キーチェーン

use keyring::Entry;
use serde::{Deserialize, Serialize};

const SERVICE: &str = "com.switchbotter.app";
const USER: &str = "switchbot-api";

#[derive(Clone, Serialize, Deserialize)]
pub struct Credentials {
    pub token: String,
    pub secret: String,
}

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, USER).map_err(|e| format!("資格情報ストアを開けませんでした: {e}"))
}

pub fn load() -> Result<Option<Credentials>, String> {
    match entry()?.get_password() {
        Ok(s) => serde_json::from_str(&s)
            .map(Some)
            .map_err(|e| format!("保存された認証情報が壊れています: {e}")),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("認証情報を読み込めませんでした: {e}")),
    }
}

pub fn save(creds: &Credentials) -> Result<(), String> {
    let json = serde_json::to_string(creds).map_err(|e| e.to_string())?;
    entry()?
        .set_password(&json)
        .map_err(|e| format!("認証情報を保存できませんでした: {e}"))
}

pub fn clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("認証情報を削除できませんでした: {e}")),
    }
}
