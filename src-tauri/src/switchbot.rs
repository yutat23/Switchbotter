//! SwitchBot API v1.1 クライアント
//! https://github.com/OpenWonderLabs/SwitchBotAPI

use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, Mac};
use reqwest::{Client, Method, StatusCode};
use serde_json::Value;
use sha2::Sha256;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::credentials::Credentials;
use crate::error::{AppError, AppResult};

const BASE_URL: &str = "https://api.switch-bot.com/v1.1";

/// 署名付きリクエストを送り、成功時はレスポンスの `body` を返す
pub async fn request(
    client: &Client,
    creds: &Credentials,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> AppResult<Value> {
    // 署名: base64(HMAC-SHA256(secret, token + t + nonce))
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| AppError::with("internal", e))?
        .as_millis()
        .to_string();
    let nonce = uuid::Uuid::new_v4().to_string();
    let mut mac = Hmac::<Sha256>::new_from_slice(creds.secret.as_bytes())
        .map_err(|e| AppError::with("internal", e))?;
    mac.update(format!("{}{}{}", creds.token, t, nonce).as_bytes());
    let sign = STANDARD.encode(mac.finalize().into_bytes());

    let mut req = client
        .request(method, format!("{BASE_URL}{path}"))
        .header("Authorization", &creds.token)
        .header("sign", sign)
        .header("nonce", nonce)
        .header("t", t)
        .header("Content-Type", "application/json; charset=utf8");
    if let Some(b) = body {
        req = req.body(b.to_string());
    }

    let res = req.send().await.map_err(|e| AppError::with("network", e))?;

    match res.status() {
        // 401 は認証失敗だけでなく、1日の呼び出し上限（10,000回）超過でも返る（公式 README の Request limit）。
        // どちらかは呼び出し側（AppState::call）で判断する
        StatusCode::UNAUTHORIZED => return Err(AppError::new("unauthorized")),
        StatusCode::FORBIDDEN => return Err(AppError::new("auth")),
        StatusCode::TOO_MANY_REQUESTS => return Err(AppError::new("rateLimit")),
        s if !s.is_success() => return Err(AppError::with("http", s.as_u16())),
        _ => {}
    }

    let v: Value = res.json().await.map_err(|e| AppError::with("parse", e))?;
    let code = v["statusCode"].as_i64().unwrap_or(-1);
    if code == 100 {
        Ok(v["body"].clone())
    } else {
        Err(AppError::api(code, v["message"].as_str().unwrap_or("")))
    }
}
