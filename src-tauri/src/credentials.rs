//! 認証情報（トークン・シークレット）を OS の資格情報ストアに保存する
//! Windows: 資格情報マネージャー / macOS: キーチェーン

use keyring::Entry;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const SERVICE: &str = "com.switchbotter.app";
const USER: &str = "switchbot-api";

#[derive(Clone, Serialize, Deserialize)]
pub struct Credentials {
    pub token: String,
    pub secret: String,
}

fn entry() -> AppResult<Entry> {
    Entry::new(SERVICE, USER).map_err(|e| AppError::with("keychain", e))
}

pub fn load() -> AppResult<Option<Credentials>> {
    match entry()?.get_password() {
        Ok(s) => serde_json::from_str(&s)
            .map(Some)
            .map_err(|e| AppError::with("keychain", e)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::with("keychain", e)),
    }
}

pub fn save(creds: &Credentials) -> AppResult<()> {
    let json = serde_json::to_string(creds).map_err(|e| AppError::with("internal", e))?;
    entry()?
        .set_password(&json)
        .map_err(|e| AppError::with("keychain", e))
}

pub fn clear() -> AppResult<()> {
    match entry()?.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::with("keychain", e)),
    }
}
